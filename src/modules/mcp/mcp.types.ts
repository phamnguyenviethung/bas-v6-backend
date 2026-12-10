import type { CategoryStyle } from '../confession-categories/category.constants';

export type ConfessionStatus = 'pending' | 'published' | 'hidden' | 'rejected';

export interface ConfessionMedia {
  id: string;
  confessionId: string;
  type: 'image' | 'video';
  publicId: string;
  url: string;
  format: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  duration: number | null;
  position: number;
  createdAt: string;
}

export interface StatusActor {
  kind: 'staff' | 'system' | 'unknown';
  nickname: string | null;
}

export interface CategorySummary {
  id: string;
  name: string;
  isActive: boolean;
  icon: string | null;
  color: string | null;
  style: CategoryStyle | null;
}

export interface AIHighlightItem {
  text: string;
  kind: 'sensitive' | 'key';
  reason: string;
}

export interface AIHighlight {
  summary: string;
  highlights: AIHighlightItem[];
  model: string;
  updatedAt: string;
  updatedBy: string | null;
}

export interface ModerationConfession {
  id: string;
  content: string;
  status: ConfessionStatus;
  statusAppliedAt: string | null;
  statusAppliedBy: StatusActor;
  mediaCount: number;
  visitorId: string | null;
  ipHash: string | null;
  userAgent: string | null;
  createdAt: string;
  updatedAt: string;
  media: ConfessionMedia[];
  categories: CategorySummary[];
  reactions: {
    counts: Record<string, number>;
    mine: string | null;
  };
  classification?: {
    status: string;
    probabilities?: Array<{ categoryId: string; name: string; score: number }>;
    error?: string | null;
  };
  aiHighlight?: AIHighlight | null;
}

export interface ModerationPage {
  items: ModerationConfession[];
  nextCursor: string | null;
}

export interface ModerationSummary {
  total: number;
  pending: number;
  published: number;
  hidden: number;
  rejected: number;
}

export interface ConfessionHistoryEntry {
  id: string;
  confessionId: string;
  fromStatus: ConfessionStatus | null;
  toStatus: ConfessionStatus;
  changedBy: string | null;
  actor: StatusActor;
  reason: string | null;
  createdAt: string;
}

export interface PendingInsights {
  pendingCount: number;
  ageBuckets?: Record<string, number>;
  categoryDistribution?: Array<{ categoryId: string; name: string; count: number }>;
  [key: string]: unknown;
}

export interface Category {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  style: CategoryStyle | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StaffMe {
  user: {
    id: string;
    name: string;
    email: string;
    isSuperAdmin: boolean;
    roles: Array<{ id: string; code: string; name: string }>;
    permissions: string[];
    profile?: {
      nickname: string | null;
      isActive: boolean;
      onboardingCompleted: boolean;
    };
  };
}
