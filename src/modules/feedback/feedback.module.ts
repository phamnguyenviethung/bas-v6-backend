import { Elysia, status, ValidationError } from 'elysia';
import { Value } from '@sinclair/typebox/value';
import { permitted } from '@/lib/auth-guard';
import { accessDeniedSchema } from '../permissions/permissions.schema';
import { extractFingerprint, RateLimitError } from '../confession/confession.tracking';
import {
  adminFeedbackItemSchema,
  adminFeedbackListQuerySchema,
  adminFeedbackPageSchema,
  createFeedbackBodySchema,
  feedbackSummarySchema,
  publicFeedbackSchema
} from './feedback.schema';
import { createFeedback, FeedbackError, getFeedbackSummary, listFeedback } from './feedback.service';

const publicRoutes = new Elysia({ name: 'modules.feedback.public' })
  .model({ PublicFeedback: publicFeedbackSchema })
  .post(
    '/feedback',
    async ({ body, request }) => {
      const fingerprint = extractFingerprint(request, body.visitorId);
      return status(201, await createFeedback({ rating: body.rating, message: body.message, fingerprint }));
    },
    {
      transform: ({ body }) => {
        if (!Value.Check(createFeedbackBodySchema, body)) {
          throw new ValidationError('body', createFeedbackBodySchema, body);
        }
      },
      body: createFeedbackBodySchema,
      response: { 201: 'PublicFeedback' },
      detail: { summary: 'Submit optional visitor feedback', tags: ['Feedback'] }
    }
  );

const adminRoutes = new Elysia({
  name: 'modules.feedback.admin',
  prefix: '/admin/feedback',
  detail: { security: [{ bearerAuth: [] }] }
})
  .use(permitted('feedback:read'))
  .model({
    AdminFeedbackItem: adminFeedbackItemSchema,
    AdminFeedbackPage: adminFeedbackPageSchema,
    FeedbackSummary: feedbackSummarySchema
  })
  .get('/', ({ query }) => listFeedback(query), {
    query: adminFeedbackListQuerySchema,
    response: { 200: 'AdminFeedbackPage', 403: accessDeniedSchema },
    detail: { summary: 'List visitor feedback', tags: ['AdminFeedback'] }
  })
  .get('/summary', () => getFeedbackSummary(), {
    response: { 200: 'FeedbackSummary', 403: accessDeniedSchema },
    detail: { summary: 'Summarize visitor feedback ratings', tags: ['AdminFeedback'] }
  });

export const feedbackModule = new Elysia({ name: 'modules.feedback' })
  .onError(({ error, code }) => {
    if (error instanceof RateLimitError) {
      return status(429, { message: 'Too many feedback submissions, please slow down' });
    }
    if (error instanceof FeedbackError) {
      return status(error.status, { message: error.message });
    }
    if (code === 'VALIDATION' || code === 'NOT_FOUND') return;
    return status(500, { message: 'Internal server error' });
  })
  .use(publicRoutes)
  .use(adminRoutes);
