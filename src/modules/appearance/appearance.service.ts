import { randomUUID } from 'node:crypto';
import { requireSuperAdmin, staffTransaction } from '../staff/staff.service';
import { and, asc, desc, eq, gt, lt, ne } from 'drizzle-orm';
import db from '@/lib/db/orm';
import { siteAppearance, siteThemeSchedules } from '@/lib/db/schema';
import {
  AppearanceError,
  defaultAppearance,
  resolveFromSchedules,
  validateScheduleInput,
  type Appearance,
  type AppearanceTarget
} from './appearance.rules';

export type ScheduleInput = Appearance & { startsAt: Date; endsAt: Date; label?: string | null };
type Transaction = Parameters<Parameters<typeof staffTransaction>[0]>[0];

export async function readAppearance(target: AppearanceTarget = 'confessions') {
  const [row] = await db.select().from(siteAppearance).where(eq(siteAppearance.id, target));
  return row ?? { ...defaultAppearance, updatedAt: null, updatedBy: null };
}
export async function saveAppearance(input: Appearance, actor: string, target: AppearanceTarget = 'confessions') {
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actor);
    const values = { ...input, updatedAt: new Date(), updatedBy: actor };
    const [row] = await tx
      .insert(siteAppearance)
      .values({ id: target, ...values })
      .onConflictDoUpdate({ target: siteAppearance.id, set: values })
      .returning();
    return row!;
  });
}

/** The scheduled theme when one is running, otherwise the admin default, plus when that answer expires. */
export async function resolveAppearance(target: AppearanceTarget, now = new Date()) {
  const [fallback, upcoming] = await Promise.all([
    readAppearance(target),
    db
      .select()
      .from(siteThemeSchedules)
      .where(and(eq(siteThemeSchedules.target, target), gt(siteThemeSchedules.endsAt, now)))
      .orderBy(asc(siteThemeSchedules.startsAt))
      .limit(2)
  ]);
  return resolveFromSchedules(fallback, upcoming, now);
}

export function listSchedules(target: AppearanceTarget, includeEnded = false, now = new Date()) {
  return db
    .select()
    .from(siteThemeSchedules)
    .where(
      includeEnded
        ? eq(siteThemeSchedules.target, target)
        : and(eq(siteThemeSchedules.target, target), gt(siteThemeSchedules.endsAt, now))
    )
    .orderBy(includeEnded ? desc(siteThemeSchedules.startsAt) : asc(siteThemeSchedules.startsAt));
}

// staffTransaction holds a global advisory lock, so concurrent writers cannot both pass this check.
async function assertNoOverlap(tx: Transaction, target: AppearanceTarget, input: ScheduleInput, ignoreId?: string) {
  const [conflict] = await tx
    .select({
      id: siteThemeSchedules.id,
      label: siteThemeSchedules.label,
      startsAt: siteThemeSchedules.startsAt,
      endsAt: siteThemeSchedules.endsAt
    })
    .from(siteThemeSchedules)
    .where(
      and(
        eq(siteThemeSchedules.target, target),
        lt(siteThemeSchedules.startsAt, input.endsAt),
        gt(siteThemeSchedules.endsAt, input.startsAt),
        ignoreId ? ne(siteThemeSchedules.id, ignoreId) : undefined
      )
    )
    .orderBy(asc(siteThemeSchedules.startsAt))
    .limit(1)
    .for('update');
  if (conflict) throw new AppearanceError(409, 'Schedule overlaps another schedule', conflict);
}

function scheduleValues(input: ScheduleInput) {
  return {
    themeId: input.themeId,
    decorEnabled: input.decorEnabled,
    effectsEnabled: input.effectsEnabled,
    label: input.label?.trim() || null,
    startsAt: input.startsAt,
    endsAt: input.endsAt
  };
}

export async function createSchedule(target: AppearanceTarget, input: ScheduleInput, actor: string, now = new Date()) {
  validateScheduleInput(input);
  if (input.endsAt <= now) throw new AppearanceError(422, 'Schedule has already ended');
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actor);
    await assertNoOverlap(tx, target, input);
    const [row] = await tx
      .insert(siteThemeSchedules)
      .values({ id: randomUUID(), target, ...scheduleValues(input), createdBy: actor, updatedBy: actor })
      .returning();
    return row!;
  });
}

export async function updateSchedule(target: AppearanceTarget, id: string, input: ScheduleInput, actor: string) {
  validateScheduleInput(input);
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actor);
    await assertNoOverlap(tx, target, input, id);
    const [row] = await tx
      .update(siteThemeSchedules)
      .set({ ...scheduleValues(input), updatedBy: actor, updatedAt: new Date() })
      .where(and(eq(siteThemeSchedules.id, id), eq(siteThemeSchedules.target, target)))
      .returning();
    if (!row) throw new AppearanceError(404, 'Schedule not found');
    return row;
  });
}

export async function deleteSchedule(target: AppearanceTarget, id: string, actor: string) {
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actor);
    const [row] = await tx
      .delete(siteThemeSchedules)
      .where(and(eq(siteThemeSchedules.id, id), eq(siteThemeSchedules.target, target)))
      .returning({ id: siteThemeSchedules.id });
    if (!row) throw new AppearanceError(404, 'Schedule not found');
  });
}
