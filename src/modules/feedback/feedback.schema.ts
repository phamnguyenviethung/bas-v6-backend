import { t } from 'elysia';
import {
  FEEDBACK_MAX_LIMIT,
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_RATING_MAX,
  FEEDBACK_RATING_MIN
} from './feedback.constants';

export const createFeedbackBodySchema = t.Object(
  {
    rating: t.Number({ minimum: FEEDBACK_RATING_MIN, maximum: FEEDBACK_RATING_MAX, multipleOf: 1 }),
    message: t.Optional(t.String({ maxLength: FEEDBACK_MESSAGE_MAX })),
    visitorId: t.Optional(t.String({ minLength: 1 }))
  },
  { additionalProperties: false }
);

export const publicFeedbackSchema = t.Object(
  {
    id: t.String(),
    rating: t.Number(),
    message: t.Nullable(t.String()),
    createdAt: t.Date()
  },
  { additionalProperties: false }
);

export const adminFeedbackItemSchema = t.Object(
  {
    id: t.String(),
    rating: t.Number(),
    message: t.Nullable(t.String()),
    createdAt: t.Date()
  },
  { additionalProperties: false }
);

export const adminFeedbackListQuerySchema = t.Object(
  {
    limit: t.Optional(t.Integer({ minimum: 1, maximum: FEEDBACK_MAX_LIMIT })),
    offset: t.Optional(t.Integer({ minimum: 0 })),
    rating: t.Optional(t.Integer({ minimum: FEEDBACK_RATING_MIN, maximum: FEEDBACK_RATING_MAX })),
    hasMessage: t.Optional(t.Boolean()),
    search: t.Optional(t.String({ maxLength: 300 }))
  },
  { additionalProperties: false }
);

export type AdminFeedbackListQuery = typeof adminFeedbackListQuerySchema.static;

export const adminFeedbackPageSchema = t.Object({
  items: t.Array(adminFeedbackItemSchema),
  total: t.Number(),
  limit: t.Number(),
  offset: t.Number()
});

export const feedbackRatingBucketSchema = t.Object({
  rating: t.Number(),
  count: t.Number()
});

export const feedbackSummarySchema = t.Object({
  total: t.Number(),
  withMessage: t.Number(),
  averageRating: t.Nullable(t.Number()),
  distribution: t.Array(feedbackRatingBucketSchema)
});
