import { and, eq, inArray } from 'drizzle-orm';
import db from '@/lib/db/orm';
import logger from '@/configs/logger.config';
import { confessionReactions, confessions } from '@/lib/db/schema';
import { CONFESSION_REACTIONS, type ConfessionReaction } from './confession.constants';
import { ConfessionError } from './confession.service';

export interface ReactionSummary {
  counts: Record<ConfessionReaction, number>;
  mine: ConfessionReaction | null;
}

const emptySummary = (): ReactionSummary => ({
  counts: Object.fromEntries(CONFESSION_REACTIONS.map((code) => [code, 0])) as ReactionSummary['counts'],
  mine: null
});

const summarize = (rows: { userId: string; reaction: ConfessionReaction }[], userId: string) => {
  const summary = emptySummary();
  for (const row of rows) {
    summary.counts[row.reaction] += 1;
    if (row.userId === userId) summary.mine = row.reaction;
  }
  return summary;
};

/** Attach one reaction summary per confession using a single query for the whole page. */
export async function withReactions<T extends { id: string }>(items: T[], userId: string) {
  if (!items.length) return [];
  const rows = await db
    .select({
      confessionId: confessionReactions.confessionId,
      userId: confessionReactions.userId,
      reaction: confessionReactions.reaction
    })
    .from(confessionReactions)
    .where(
      inArray(
        confessionReactions.confessionId,
        items.map((item) => item.id)
      )
    );
  const byId = new Map(items.map((item) => [item.id, [] as typeof rows]));
  for (const row of rows) byId.get(row.confessionId)?.push(row);
  return items.map((item) => ({ ...item, reactions: summarize(byId.get(item.id) ?? [], userId) }));
}

/** Set, change (one emote per user per confession) or clear (`null`) the caller's reaction. */
export async function setReaction(confessionId: string, userId: string, reaction: ConfessionReaction | null) {
  const exists = await db.query.confessions.findFirst({
    columns: { id: true },
    where: eq(confessions.id, confessionId)
  });
  if (!exists) throw new ConfessionError(404, 'Confession not found');
  if (reaction === null)
    await db
      .delete(confessionReactions)
      .where(and(eq(confessionReactions.confessionId, confessionId), eq(confessionReactions.userId, userId)));
  else
    await db
      .insert(confessionReactions)
      .values({ confessionId, userId, reaction })
      .onConflictDoUpdate({
        target: [confessionReactions.confessionId, confessionReactions.userId],
        set: { reaction, updatedAt: new Date() }
      });
  logger.info('cfs.mod.reaction id=%s reaction=%s by=%s', confessionId, reaction ?? 'none', userId);
  const rows = await db
    .select({
      confessionId: confessionReactions.confessionId,
      userId: confessionReactions.userId,
      reaction: confessionReactions.reaction
    })
    .from(confessionReactions)
    .where(eq(confessionReactions.confessionId, confessionId));
  return summarize(rows, userId);
}
