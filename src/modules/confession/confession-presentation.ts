import type { ConfessionStatus } from '@/lib/db/schema/main-schema';
import type { CategoryStyle } from '../confession-categories/category.constants';

export type StatusActor = { kind: 'staff' | 'system' | 'unknown'; nickname: string | null };
type HistoryActor = {
  fromStatus: ConfessionStatus | null;
  toStatus: ConfessionStatus;
  changedBy: string | null;
  reason?: string | null;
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
  row: T & {
    categoryLinks?: {
      category: {
        id: string;
        name: string;
        isActive: boolean;
        icon?: string | null;
        color?: string | null;
        style?: CategoryStyle | null;
      };
    }[];
  }
) {
  const { statusHistory, categoryLinks, ...confession } = row;
  const latest = statusHistory?.[0];
  const applied = latest?.toStatus === row.status ? latest : undefined;
  return {
    ...confession,
    categories: (categoryLinks ?? []).map(({ category }) => ({
      id: category.id,
      name: category.name,
      isActive: category.isActive,
      icon: category.icon ?? null,
      color: category.color ?? null,
      style: category.style ?? null
    })),
    statusAppliedAt: applied?.createdAt ?? null,
    statusAppliedBy: statusActor(applied),
    /** Staff note of the change that set the current status (e.g. reject reason). Dashboard only. */
    statusReason: applied?.reason?.trim() || null
  };
}

export function presentHistoryActor<T extends HistoryActor>(entry: T) {
  const { staff: _staff, ...history } = entry;
  return { ...history, actor: statusActor(entry) };
}

type PublicMediaSource = {
  id: string;
  type: 'image' | 'video';
  url: string;
  bytes?: number | null;
  position: number;
};

type PublicConfessionSource = {
  id: string;
  content: string;
  status: ConfessionStatus;
  statusAppliedAt: Date | null;
  statusAppliedBy: StatusActor;
  createdAt: Date;
  media?: PublicMediaSource[];
};

/** Allowlist only fields needed by the public confessions UI; strip tracking, audit and internal metadata. */
export function presentPublicConfession(confession: PublicConfessionSource) {
  return {
    id: confession.id,
    content: confession.content,
    status: confession.status,
    statusAppliedAt: confession.statusAppliedAt,
    statusAppliedBy: {
      kind: confession.statusAppliedBy.kind,
      nickname: confession.statusAppliedBy.nickname
    },
    createdAt: confession.createdAt,
    media: (confession.media ?? []).map((item) => ({
      id: item.id,
      type: item.type,
      url: item.url,
      bytes: item.bytes ?? null,
      position: item.position
    }))
  };
}

export function presentPublicConfessionPage(page: { items: PublicConfessionSource[]; nextCursor: string | null }) {
  return {
    items: page.items.map(presentPublicConfession),
    nextCursor: page.nextCursor
  };
}
