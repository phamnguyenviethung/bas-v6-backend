import { hasPermission, type PermissionCode } from '@/lib/access-control';
import type { ResolvedSession } from '@/lib/session-resolver';
import { highlightConfession } from '../confession/ai-highlight.service';
import {
  approveConfessions,
  getConfessionStatusHistory,
  getModerationConfession,
  getModerationSummary,
  listConfessions,
  updateConfessionStatus
} from '../confession/confession.service';
import { withModerationExtras } from '../confession/moderation.service';
import { getPendingInsights } from '../confession/pending-insights.service';
import { listCategories } from '../confession-categories/category.service';
import { replaceCategories } from '../confession-categories/classification.service';
import { getStaff } from '../staff/staff.service';
import type {
  AIHighlight,
  Category,
  ConfessionHistoryEntry,
  ConfessionStatus,
  ModerationConfession,
  ModerationPage,
  ModerationSummary,
  PendingInsights,
  StaffMe
} from './mcp.types';

export class McpAccessError extends Error {
  constructor(permission: PermissionCode) {
    super(`Bạn chưa có quyền thực hiện thao tác này (cần ${permission}).`);
    this.name = 'McpAccessError';
  }
}

/** Moderation operations bound to one authenticated staff session; each call re-checks its permission. */
export function createMcpApi(session: ResolvedSession) {
  const userId = session.sub;
  const require = (permission: PermissionCode) => {
    if (!hasPermission(session, permission)) throw new McpAccessError(permission);
  };
  const withExtras = async (confession: { id: string }) =>
    (await withModerationExtras([confession], userId))[0] as unknown as ModerationConfession;

  return {
    async getModerationSummary(): Promise<ModerationSummary> {
      require('confessions:read');
      return getModerationSummary();
    },

    async listConfessions(
      query: { cursor?: string; limit?: number; status?: string; search?: string } = {}
    ): Promise<ModerationPage> {
      require('confessions:read');
      const page = await listConfessions({
        cursor: query.cursor,
        limit: query.limit,
        moderation: {
          status: query.status && query.status !== 'all' ? (query.status as ConfessionStatus) : undefined,
          search: query.search?.trim() || undefined
        }
      });
      return { ...page, items: await withModerationExtras(page.items, userId) } as unknown as ModerationPage;
    },

    async getConfession(id: string): Promise<ModerationConfession> {
      require('confessions:read');
      return withExtras(await getModerationConfession(id));
    },

    async approveConfessions(ids: string[]): Promise<{ approvedIds: string[] }> {
      require('confessions:manage');
      return approveConfessions(ids, userId);
    },

    async updateConfessionStatus(id: string, status: ConfessionStatus, reason?: string): Promise<ModerationConfession> {
      require('confessions:manage');
      return withExtras(
        await updateConfessionStatus({ id, status, reason: reason?.trim() || undefined, changedBy: userId })
      );
    },

    async getConfessionHistory(id: string): Promise<ConfessionHistoryEntry[]> {
      require('confessions:read');
      return (await getConfessionStatusHistory(id)) as unknown as ConfessionHistoryEntry[];
    },

    async getPendingInsights(): Promise<PendingInsights> {
      require('confessions:read');
      return getPendingInsights() as unknown as PendingInsights;
    },

    async requestAiHighlight(id: string): Promise<AIHighlight> {
      require('confessions:manage');
      return (await highlightConfession(id, userId)) as unknown as AIHighlight;
    },

    async listCategories(query: { search?: string; isActive?: boolean } = {}): Promise<{ categories: Category[] }> {
      require('confessions:read');
      return (await listCategories(query)) as unknown as { categories: Category[] };
    },

    async updateConfessionCategories(id: string, categoryIds: string[]): Promise<{ success: boolean }> {
      require('confessions:manage');
      return replaceCategories(id, categoryIds);
    },

    async getStaffMe(): Promise<StaffMe> {
      const { user } = await getStaff(userId);
      const { mcpApiKey: _mcpApiKey, ...profile } = user.profile;
      return { user: { ...user, profile } } as unknown as StaffMe;
    }
  };
}

export type McpApi = ReturnType<typeof createMcpApi>;
