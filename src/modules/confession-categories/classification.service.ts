import { and, eq, inArray, sql } from 'drizzle-orm';
import db from '@/lib/db/orm';
import logger from '@/configs/logger.config';
import {
  confessionCategories as categories,
  confessionCategoryLinks as links,
  confessionClassificationTasks as tasks,
  confessions
} from '@/lib/db/schema';
import { CategoryError } from './category.schema';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export interface ClassificationJob {
  confessionId: string;
  version: number;
}
let enqueue: ((job: ClassificationJob) => Promise<void>) | undefined;
export function setClassificationEnqueuer(callback: typeof enqueue) {
  enqueue = callback;
}
/** An enqueue failure never changes the successful submission; the DB outbox remains pending. */
export function notifyClassification(job: ClassificationJob) {
  void enqueue?.(job).catch(() => {});
}
export async function lockConfession(tx: Tx, id: string) {
  const [row] = await tx.select({ id: confessions.id }).from(confessions).where(eq(confessions.id, id)).for('update');
  if (!row) throw new CategoryError(404, 'Confession not found');
}
export async function replaceCategories(id: string, categoryIds: string[], actorId?: string) {
  if (new Set(categoryIds).size !== categoryIds.length) throw new CategoryError(422, 'Duplicate category IDs');
  await db.transaction(async (tx) => {
    await lockConfession(tx, id);
    const existing = await tx.select().from(links).where(eq(links.confessionId, id));
    const selected = categoryIds.length
      ? await tx.select().from(categories).where(inArray(categories.id, categoryIds)).for('share')
      : [];
    if (
      selected.length !== categoryIds.length ||
      selected.some((category) => !category.isActive && !existing.some((link) => link.categoryId === category.id))
    ) {
      throw new CategoryError(422, 'Select existing active categories');
    }
    await tx.delete(links).where(eq(links.confessionId, id));
    if (categoryIds.length)
      await tx.insert(links).values(categoryIds.map((categoryId) => ({ confessionId: id, categoryId })));
    await tx
      .insert(tasks)
      .values({ confessionId: id, status: 'manual', completedAt: new Date() })
      .onConflictDoUpdate({
        target: tasks.confessionId,
        set: {
          version: sql`${tasks.version} + 1`,
          status: 'manual',
          attempts: 0,
          model: null,
          probabilities: null,
          error: null,
          completedAt: new Date(),
          dispatchedAt: null
        }
      });
  });
  logger.info(
    'cfs.mod.categories id=%s categories=%s by=%s',
    id,
    categoryIds.length ? categoryIds.join(',') : 'none',
    actorId ?? 'unknown'
  );
  return { success: true };
}
export async function retryClassification(id: string, actorId?: string) {
  const job = await db.transaction(async (tx) => {
    await lockConfession(tx, id);
    const [current] = await tx.select().from(tasks).where(eq(tasks.confessionId, id));
    if (current && ['pending', 'processing'].includes(current.status))
      return { confessionId: id, version: current.version };
    const [task] = await tx
      .insert(tasks)
      .values({ confessionId: id })
      .onConflictDoUpdate({
        target: tasks.confessionId,
        set: {
          version: sql`${tasks.version} + 1`,
          status: 'pending',
          attempts: 0,
          model: null,
          probabilities: null,
          error: null,
          completedAt: null,
          dispatchedAt: null
        }
      })
      .returning();
    return { confessionId: id, version: task!.version };
  });
  notifyClassification(job);
  logger.info('cfs.mod.classify_retry id=%s v=%s by=%s', id, job.version, actorId ?? 'unknown');
  return { accepted: true };
}
export function presentClassification(task?: typeof tasks.$inferSelect) {
  return {
    status: task?.status ?? ('unclassified' as const),
    source: task?.status === 'manual' ? ('manual' as const) : task?.model ? ('ai' as const) : null,
    model: task?.model ?? null,
    attempts: task?.attempts ?? 0,
    error: task?.error ?? null,
    completedAt: task?.completedAt ?? null
  };
}
export async function withClassifications<T extends { id: string }>(items: T[]) {
  const rows = items.length
    ? await db
        .select()
        .from(tasks)
        .where(
          inArray(
            tasks.confessionId,
            items.map((item) => item.id)
          )
        )
    : [];
  return items.map((item) => ({
    ...item,
    classification: presentClassification(rows.find((task) => task.confessionId === item.id))
  }));
}
export function selectBestCategory<T extends { id: string }>(
  active: T[],
  probabilities: Record<string, number>,
  threshold: number
): T | null {
  const candidates = active
    .filter((category) => {
      const score = probabilities[category.id];
      return score !== undefined && score >= threshold;
    })
    .sort((a, b) => probabilities[b.id]! - probabilities[a.id]! || a.id.localeCompare(b.id));
  return candidates[0] ?? null;
}

export async function applyClassification(
  job: ClassificationJob,
  probabilities: Record<string, number>,
  threshold: number,
  model: string
) {
  const outcome = await db.transaction(async (tx) => {
    await lockConfession(tx, job.confessionId);
    const [task] = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.confessionId, job.confessionId), eq(tasks.version, job.version)));
    if (!task || !['pending', 'processing'].includes(task.status)) return { state: 'ignored' as const };
    // Shared row locks serialize application against deactivation/deletion.
    const ids = Object.keys(probabilities);
    const active = ids.length
      ? await tx
          .select()
          .from(categories)
          .where(and(inArray(categories.id, ids), eq(categories.isActive, true)))
          .for('share')
      : [];
    await tx.delete(links).where(eq(links.confessionId, job.confessionId));
    const best = selectBestCategory(active, probabilities, threshold);
    if (best) await tx.insert(links).values([{ confessionId: job.confessionId, categoryId: best.id }]);
    await tx
      .update(tasks)
      .set({ status: ids.length ? 'completed' : 'skipped', probabilities, model, error: null, completedAt: new Date() })
      .where(and(eq(tasks.confessionId, job.confessionId), eq(tasks.version, job.version)));
    return ids.length ? { state: 'done' as const, best } : { state: 'skipped' as const };
  });

  if (outcome.state === 'ignored') {
    logger.info('cfs.classify.ignored id=%s v=%s reason=stale', job.confessionId, job.version);
  } else if (outcome.state === 'skipped') {
    logger.info('cfs.classify.skipped id=%s v=%s reason=no_active_categories', job.confessionId, job.version);
  } else {
    const matched = outcome.best ? `${outcome.best.name}(${probabilities[outcome.best.id]!.toFixed(2)})` : 'none';
    logger.info('cfs.classify.done id=%s v=%s category=%s model=%s', job.confessionId, job.version, matched, model);
  }
}
