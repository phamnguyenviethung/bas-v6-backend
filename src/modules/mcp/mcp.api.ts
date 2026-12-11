import { hasPermission, PERMISSIONS, type PermissionCode } from '@/lib/access-control';
import type { ResolvedSession } from '@/lib/session-resolver';
import {
  createSchedule,
  deleteSchedule,
  listSchedules,
  readAppearance,
  resolveAppearance,
  saveAppearance,
  updateSchedule,
  type ScheduleInput
} from '../appearance/appearance.service';
import {
  AppearanceError,
  validAppearance,
  type Appearance,
  type AppearanceTarget
} from '../appearance/appearance.rules';
import { getModerationAnalytics, type AnalyticsPeriod } from '../confession/analytics.service';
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
import {
  deleteCategory,
  listCategories,
  saveCategory,
  type CategoryInput
} from '../confession-categories/category.service';
import { replaceCategories, retryClassification } from '../confession-categories/classification.service';
import { readFaqs, saveFaqs } from '../faqs/faq.service';
import { validFaqItems, type FaqItem } from '../faqs/faq.schema';
import { getFeedbackSummary, listFeedback } from '../feedback/feedback.service';
import type { AdminFeedbackListQuery } from '../feedback/feedback.schema';
import { createRole, deleteRole, listRoles, updateRole } from '../roles/roles.service';
import {
  createStaff,
  deleteStaff,
  getStaff,
  importStaff,
  listStaff,
  setStaffRoles,
  updateStaff
} from '../staff/staff.service';
import type { CreateStaffInput, ListStaffQuery, UpdateStaffInput } from '../staff/staff.schema';
import { faqDocToText, faqTextToDoc } from './mcp.faq-text';
import { McpInputError } from './mcp.tool-helpers';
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
  readonly status = 403;
  constructor(permission: PermissionCode | 'super-admin') {
    super(
      permission === 'super-admin'
        ? 'Bạn cần quyền Super Admin để thực hiện thao tác này.'
        : `Bạn chưa có quyền thực hiện thao tác này (cần ${permission}).`
    );
    this.name = 'McpAccessError';
  }
}

export type FaqUpsertInput = { id?: string; question: string; answer: string; visible?: boolean; position?: number };

function withoutKey<T extends { profile: { mcpApiKey?: string | null } }>(user: T) {
  const { mcpApiKey: _mcpApiKey, ...profile } = user.profile;
  return { ...user, profile };
}

function readableFaqs(row: Awaited<ReturnType<typeof readFaqs>>) {
  return {
    revision: row.revision,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    items: (row.items as FaqItem[]).map((item) => ({ ...item, answerText: faqDocToText(item.answer) }))
  };
}

/** Moderation operations bound to one authenticated staff session; each call re-checks its permission. */
export function createMcpApi(session: ResolvedSession) {
  const userId = session.sub;
  const require = (permission: PermissionCode) => {
    if (!hasPermission(session, permission)) throw new McpAccessError(permission);
  };
  const requireSuperAdmin = () => {
    if (!session.isSuperAdmin) throw new McpAccessError('super-admin');
  };
  const writeFaqs = async (change: (items: FaqItem[]) => FaqItem[]) => {
    require('content:manage');
    const current = await readFaqs();
    const items = change(current.items as FaqItem[]);
    if (!validFaqItems(items)) throw new McpInputError('Câu hỏi và câu trả lời không được trống; ID không được trùng.');
    const row = await saveFaqs({ revision: current.revision, items }, userId);
    if (!row) throw new McpInputError('FAQ vừa được cập nhật ở nơi khác. Hãy đọc lại danh sách rồi thử lại.');
    return readableFaqs(row);
  };
  const withExtras = async (confession: { id: string }) =>
    (await withModerationExtras([confession], userId))[0] as unknown as ModerationConfession;

  return {
    actorId: userId,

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
      return replaceCategories(id, categoryIds, userId);
    },

    async getStaffMe(): Promise<StaffMe> {
      const { user } = await getStaff(userId);
      return { user: withoutKey(user) } as unknown as StaffMe;
    },

    async retryClassification(id: string) {
      require('confessions:manage');
      return retryClassification(id, userId);
    },

    async getModerationAnalytics(days: AnalyticsPeriod) {
      require('confessions:read');
      return getModerationAnalytics(userId, days);
    },

    async listFeedback(query: AdminFeedbackListQuery) {
      require('feedback:read');
      return listFeedback(query);
    },

    async getFeedbackSummary() {
      require('feedback:read');
      return getFeedbackSummary();
    },

    async listFaqs() {
      require('content:manage');
      return readableFaqs(await readFaqs());
    },

    async upsertFaq(input: FaqUpsertInput) {
      return writeFaqs((items) => {
        const index = input.id ? items.findIndex((item) => item.id === input.id) : -1;
        if (input.id && index < 0) throw new McpInputError(`Không tìm thấy FAQ ${input.id}`);
        const existing = index >= 0 ? items[index] : undefined;
        const item: FaqItem = {
          id: existing?.id ?? crypto.randomUUID(),
          question: input.question.trim(),
          answer: faqTextToDoc(input.answer),
          visible: input.visible ?? existing?.visible ?? true
        };
        const rest = items.filter((_, i) => i !== index);
        const position = Math.min(Math.max(input.position ?? (index >= 0 ? index : rest.length), 0), rest.length);
        return [...rest.slice(0, position), item, ...rest.slice(position)];
      });
    },

    async deleteFaq(id: string) {
      return writeFaqs((items) => {
        if (!items.some((item) => item.id === id)) throw new McpInputError(`Không tìm thấy FAQ ${id}`);
        return items.filter((item) => item.id !== id);
      });
    },

    listPermissions() {
      return PERMISSIONS;
    },

    async saveCategory(id: string | undefined, input: Partial<CategoryInput>) {
      requireSuperAdmin();
      return saveCategory(id, input);
    },

    async deleteCategory(id: string) {
      requireSuperAdmin();
      return deleteCategory(id);
    },

    async listStaff(query: ListStaffQuery) {
      requireSuperAdmin();
      const page = await listStaff(query);
      return { ...page, users: page.users.map(withoutKey) };
    },

    async getStaff(id: string) {
      requireSuperAdmin();
      return withoutKey((await getStaff(id, undefined, false)).user);
    },

    async createStaff(input: Omit<CreateStaffInput, 'password'>) {
      requireSuperAdmin();
      return withoutKey((await createStaff(input, userId)).user);
    },

    async updateStaff(id: string, input: UpdateStaffInput) {
      requireSuperAdmin();
      return withoutKey((await updateStaff(id, input, userId)).user);
    },

    async setStaffRoles(id: string, roleIds: string[]) {
      requireSuperAdmin();
      return withoutKey((await setStaffRoles(id, roleIds, userId)).user);
    },

    async deleteStaff(id: string) {
      requireSuperAdmin();
      return deleteStaff(id, userId);
    },

    async importStaff(emails: string[]) {
      requireSuperAdmin();
      return importStaff(emails, userId);
    },

    async listRoles() {
      requireSuperAdmin();
      return listRoles();
    },

    async createRole(input: Parameters<typeof createRole>[0]) {
      requireSuperAdmin();
      return createRole(input, userId);
    },

    async updateRole(id: string, input: Parameters<typeof updateRole>[1]) {
      requireSuperAdmin();
      return updateRole(id, input, userId);
    },

    async deleteRole(id: string) {
      requireSuperAdmin();
      return deleteRole(id, userId);
    },

    async getAppearance(target: AppearanceTarget) {
      requireSuperAdmin();
      const [configured, active] = await Promise.all([readAppearance(target), resolveAppearance(target)]);
      return { target, configured, active };
    },

    async saveAppearance(target: AppearanceTarget, input: Appearance) {
      requireSuperAdmin();
      if (!validAppearance(input)) throw new AppearanceError(422, 'Effects require a seasonal theme with decorations');
      return saveAppearance(input, userId, target);
    },

    async listSchedules(includeEnded = false) {
      requireSuperAdmin();
      return listSchedules(includeEnded);
    },

    async createSchedule(input: ScheduleInput) {
      requireSuperAdmin();
      return createSchedule(input, userId);
    },

    async updateSchedule(id: string, input: ScheduleInput) {
      requireSuperAdmin();
      return updateSchedule(id, input, userId);
    },

    async deleteSchedule(id: string) {
      requireSuperAdmin();
      await deleteSchedule(id, userId);
      return { success: true };
    }
  };
}

export type McpApi = ReturnType<typeof createMcpApi>;
