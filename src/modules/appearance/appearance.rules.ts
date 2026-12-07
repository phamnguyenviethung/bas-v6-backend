import type { ThemeId } from '@/lib/db/schema/appearance-schema';

export type { ThemeId };
export type AppearanceTarget = 'confessions' | 'dashboard';
export type Appearance = { themeId: ThemeId; decorEnabled: boolean; effectsEnabled: boolean };
export const defaultAppearance: Appearance = { themeId: 'default', decorEnabled: true, effectsEnabled: false };
export function publicAppearance(input: Appearance): Appearance {
  return { themeId: input.themeId, decorEnabled: input.decorEnabled, effectsEnabled: input.effectsEnabled };
}
export function validAppearance(input: Appearance) {
  return !input.effectsEnabled || (input.decorEnabled && input.themeId !== 'default');
}

export const SCHEDULE_LABEL_MAX = 80;
export type ScheduleWindow = Appearance & { id: string; label: string | null; startsAt: Date; endsAt: Date };
export type ResolvedAppearance = Appearance & {
  source: 'default' | 'schedule';
  label: string | null;
  activeUntil: Date | null;
};

export class AppearanceError extends Error {
  constructor(
    public readonly status: 404 | 409 | 422,
    message: string,
    public readonly conflict?: { id: string; label: string | null; startsAt: Date; endsAt: Date }
  ) {
    super(message);
  }
}

/** Ranges are half-open, so one schedule may end exactly when the next begins. */
export function rangesOverlap(a: { startsAt: Date; endsAt: Date }, b: { startsAt: Date; endsAt: Date }) {
  return a.startsAt < b.endsAt && b.startsAt < a.endsAt;
}

/** `upcoming` must be sorted by startsAt and contain only windows that have not ended yet. */
export function resolveFromSchedules(fallback: Appearance, upcoming: ScheduleWindow[], now: Date): ResolvedAppearance {
  const active = upcoming.find((item) => item.startsAt <= now && now < item.endsAt);
  if (active) {
    return { ...publicAppearance(active), source: 'schedule', label: active.label, activeUntil: active.endsAt };
  }
  const next = upcoming.find((item) => item.startsAt > now);
  return { ...publicAppearance(fallback), source: 'default', label: null, activeUntil: next?.startsAt ?? null };
}

export function validateScheduleInput(input: Appearance & { startsAt: Date; endsAt: Date; label?: string | null }) {
  if (!validAppearance(input)) throw new AppearanceError(422, 'Effects require a seasonal theme with decorations');
  if (Number.isNaN(input.startsAt.getTime()) || Number.isNaN(input.endsAt.getTime())) {
    throw new AppearanceError(422, 'Invalid schedule time');
  }
  if (input.endsAt <= input.startsAt) throw new AppearanceError(422, 'Schedule must end after it starts');
  if ((input.label?.trim().length ?? 0) > SCHEDULE_LABEL_MAX) {
    throw new AppearanceError(422, `Label must be at most ${SCHEDULE_LABEL_MAX} characters`);
  }
}
