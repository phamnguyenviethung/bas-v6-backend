import type { ConfessionStatus } from '@/lib/db/schema/main-schema';

export type StatusActor = { kind: 'staff' | 'system' | 'unknown'; nickname: string | null };
type HistoryActor = {
  fromStatus: ConfessionStatus | null;
  toStatus: ConfessionStatus;
  changedBy: string | null;
  createdAt: Date;
  staff?: { nickname: string | null } | null;
};

export function statusActor(entry?: HistoryActor): StatusActor {
  if (!entry) return { kind: 'unknown', nickname: null };
  if (entry.changedBy) return { kind: 'staff', nickname: entry.staff?.nickname || null };
  return { kind: entry.fromStatus === null ? 'system' : 'unknown', nickname: null };
}

/** Do not expose internal audit rows, actor IDs or staff profiles to the public app. */
export function presentConfessionStatus<T extends { status: ConfessionStatus; statusHistory?: HistoryActor[] }>(
  row: T & { categoryLinks?: { category: { id: string; name: string; isActive: boolean } }[] }
) {
  const { statusHistory, categoryLinks, ...confession } = row;
  const latest = statusHistory?.[0];
  const applied = latest?.toStatus === row.status ? latest : undefined;
  return {
    ...confession,
    categories: (categoryLinks ?? []).map(({ category }) => ({
      id: category.id,
      name: category.name,
      isActive: category.isActive
    })),
    statusAppliedAt: applied?.createdAt ?? null,
    statusAppliedBy: statusActor(applied)
  };
}

export function presentHistoryActor<T extends HistoryActor>(entry: T) {
  const { staff: _staff, ...history } = entry;
  return { ...history, actor: statusActor(entry) };
}
