import { accessDeniedSchema } from '../permissions/permissions.schema';
import { Elysia, status, t } from 'elysia';
import { permitted } from '@/lib/auth-guard';
import { permissionDenied } from '@/lib/access-guards';
import { highlightConfession, withAiHighlights } from './ai-highlight.service';
import { getPendingInsights, pendingInsightsSchema } from './pending-insights.service';
import { getModerationAnalytics, moderationAnalyticsSchema } from './analytics.service';
import {
  moderationPageSchema,
  moderationConfessionSchema,
  aiHighlightSchema,
  confessionSchema,
  reactionSchema,
  reactionSummarySchema,
  statusActorSchema
} from './confession.schema';
import { setReaction, withReactions } from './reaction.service';
import { MAX_BULK_APPROVAL_SIZE, MAX_PAGE_SIZE, STATUS_REASON_MAX } from './confession.constants';
import {
  approveConfessions,
  ConfessionError,
  getConfessionStatusHistory,
  getModerationConfession,
  getModerationSummary,
  listConfessions,
  updateConfessionStatus
} from './confession.service';

import { CategoryError } from '../confession-categories/category.schema';
import {
  replaceCategories,
  retryClassification,
  withClassifications
} from '../confession-categories/classification.service';

const withModerationExtras = async <T extends { id: string }>(items: T[], userId: string) =>
  withReactions(await withAiHighlights(await withClassifications(items)), userId);
const statusSchema = confessionSchema.properties.status;
export const historySchema = t.Object({
  id: t.String(),
  confessionId: t.String(),
  fromStatus: t.Nullable(statusSchema),
  toStatus: statusSchema,
  changedBy: t.Nullable(t.String()),
  actor: statusActorSchema,
  reason: t.Nullable(t.String()),
  createdAt: t.Date()
});
export const moderationModule = new Elysia({ name: 'modules.moderation', prefix: '/admin/confessions' })
  .onError(({ error }) => {
    if (error instanceof ConfessionError || error instanceof CategoryError)
      return status(error.status, { message: error.message });
  })
  .use(permitted('confessions:read'))
  .model({
    ModerationConfession: moderationConfessionSchema,
    ModerationPage: moderationPageSchema,
    ConfessionHistory: historySchema
  })
  .get(
    '/analytics',
    ({ query, session }) =>
      getModerationAnalytics(
        session.sub as string,
        query.days === '1' ? 1 : query.days === '15' ? 15 : query.days === '30' ? 30 : 7
      ),
    {
      query: t.Object({
        days: t.Optional(t.Union([t.Literal('1'), t.Literal('7'), t.Literal('15'), t.Literal('30')]))
      }),
      response: moderationAnalyticsSchema,
      detail: { summary: 'Get team and personal moderation analytics', tags: ['Moderation'] }
    }
  )
  .get('/summary', () => getModerationSummary(), {
    response: t.Object({
      total: t.Number(),
      pending: t.Number(),
      published: t.Number(),
      hidden: t.Number(),
      rejected: t.Number()
    }),
    detail: { summary: 'Get moderation totals', tags: ['Moderation'] }
  })
  .get('/pending-insights', () => getPendingInsights(), {
    response: pendingInsightsSchema,
    detail: { summary: 'Summarize pending confessions by category and age', tags: ['Moderation'] }
  })
  .get(
    '/',
    async ({ query, session }) => {
      const page = await listConfessions({
        cursor: query.cursor,
        limit: query.limit,
        moderation: { status: query.status, search: query.search }
      });
      return { ...page, items: await withModerationExtras(page.items, session.sub as string) };
    },
    {
      query: t.Object({
        cursor: t.Optional(t.String()),
        limit: t.Optional(t.Integer({ minimum: 1, maximum: MAX_PAGE_SIZE })),
        status: t.Optional(statusSchema),
        search: t.Optional(t.String({ maxLength: 300 }))
      }),
      response: 'ModerationPage',
      detail: { summary: 'List all confession statuses for moderation', tags: ['Moderation'] }
    }
  )
  .post('/approve', ({ body, session }) => approveConfessions(body.ids, session.sub as string), {
    beforeHandle: ({ session }) => permissionDenied(session, 'confessions:manage'),
    body: t.Object({
      ids: t.Array(t.String({ minLength: 1 }), { minItems: 1, maxItems: MAX_BULK_APPROVAL_SIZE, uniqueItems: true })
    }),
    response: { 200: t.Object({ approvedIds: t.Array(t.String()) }), 403: accessDeniedSchema },
    detail: { summary: 'Approve and publish a selection of pending confessions', tags: ['Moderation'] }
  })
  .get(
    '/:id',
    async ({ params, session }) =>
      (await withModerationExtras([await getModerationConfession(params.id)], session.sub as string))[0]!,
    {
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      response: { 200: 'ModerationConfession', 403: accessDeniedSchema },
      detail: { summary: 'Open a confession for moderation', tags: ['Moderation'] }
    }
  )
  .patch(
    '/:id/status',
    async ({ params, body, session }) =>
      (
        await withModerationExtras(
          [await updateConfessionStatus({ id: params.id, ...body, changedBy: session.sub as string })],
          session.sub as string
        )
      )[0]!,
    {
      beforeHandle: ({ session }) => permissionDenied(session, 'confessions:manage'),
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      body: t.Object({ status: statusSchema, reason: t.Optional(t.String({ maxLength: STATUS_REASON_MAX })) }),
      response: { 200: 'ModerationConfession', 403: accessDeniedSchema },
      detail: { summary: 'Update a confession status', tags: ['Moderation'] }
    }
  )
  .put('/:id/reaction', ({ params, body, session }) => setReaction(params.id, session.sub as string, body.reaction), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    body: t.Object({ reaction: t.Nullable(reactionSchema) }, { additionalProperties: false }),
    response: reactionSummarySchema,
    detail: { summary: 'Set, change or clear my reaction on a confession', tags: ['Moderation'] }
  })
  .put('/:id/categories', ({ params, body }) => replaceCategories(params.id, body.categoryIds), {
    beforeHandle: ({ session }) => permissionDenied(session, 'confessions:manage'),
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    body: t.Object(
      { categoryIds: t.Array(t.String({ minLength: 1 }), { uniqueItems: true }) },
      { additionalProperties: false }
    ),
    response: { 200: t.Object({ success: t.Boolean() }), 403: accessDeniedSchema },
    detail: { tags: ['Moderation'], summary: 'Replace confession categories manually' }
  })
  .post('/:id/classification/retry', async ({ params }) => status(202, await retryClassification(params.id)), {
    beforeHandle: ({ session }) => permissionDenied(session, 'confessions:manage'),
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    response: { 202: t.Object({ accepted: t.Boolean() }), 403: accessDeniedSchema },
    detail: { tags: ['Moderation'], summary: 'Request AI category classification' }
  })
  .post('/:id/ai-highlight', ({ params, session }) => highlightConfession(params.id, session.sub as string), {
    beforeHandle: ({ session }) => permissionDenied(session, 'confessions:manage'),
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    response: { 200: aiHighlightSchema, 403: accessDeniedSchema },
    detail: { summary: 'Summarize and highlight a confession with AI', tags: ['Moderation'] }
  })
  .get('/:id/history', ({ params }) => getConfessionStatusHistory(params.id), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    response: t.Array(historySchema),
    detail: { summary: 'Read confession moderation history', tags: ['Moderation'] }
  });
