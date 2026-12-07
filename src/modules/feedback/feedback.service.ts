import { randomUUID } from 'node:crypto';
import { and, count, desc, eq, gte, ilike, isNotNull, isNull, or, sql } from 'drizzle-orm';
import db from '@/lib/db/orm';
import { feedback } from '@/lib/db/schema/feedback-schema';
import { RateLimitError, type Fingerprint } from '../confession/confession.tracking';
import {
  FEEDBACK_DEFAULT_LIMIT,
  FEEDBACK_MAX_LIMIT,
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_RATE_LIMIT,
  FEEDBACK_RATING_MAX,
  FEEDBACK_RATING_MIN
} from './feedback.constants';
import type { AdminFeedbackListQuery } from './feedback.schema';

export class FeedbackError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = 'FeedbackError';
  }
}

export interface CreateFeedbackInput {
  rating: number;
  message?: string;
  fingerprint: Fingerprint;
}

export const assertFeedbackWithinRateLimit = async (fp: Fingerprint): Promise<void> => {
  const windowStart = new Date(Date.now() - FEEDBACK_RATE_LIMIT.windowMs);
  const identityMatch = fp.visitorId
    ? or(eq(feedback.visitorId, fp.visitorId), eq(feedback.ipHash, fp.ipHash))
    : eq(feedback.ipHash, fp.ipHash);

  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(feedback)
    .where(and(gte(feedback.createdAt, windowStart), identityMatch));

  if ((row?.count ?? 0) >= FEEDBACK_RATE_LIMIT.max) {
    throw new RateLimitError(FEEDBACK_RATE_LIMIT.windowMs);
  }
};

export const createFeedback = async (input: CreateFeedbackInput) => {
  if (!Number.isInteger(input.rating) || input.rating < FEEDBACK_RATING_MIN || input.rating > FEEDBACK_RATING_MAX) {
    throw new FeedbackError(422, `Rating must be an integer between ${FEEDBACK_RATING_MIN} and ${FEEDBACK_RATING_MAX}`);
  }

  const trimmed = input.message?.trim() ?? '';
  const message = trimmed.length > 0 ? trimmed : null;
  if (message && message.length > FEEDBACK_MESSAGE_MAX) {
    throw new FeedbackError(422, `Message must be at most ${FEEDBACK_MESSAGE_MAX} characters`);
  }

  await assertFeedbackWithinRateLimit(input.fingerprint);

  const [created] = await db
    .insert(feedback)
    .values({
      id: randomUUID(),
      rating: input.rating,
      message,
      visitorId: input.fingerprint.visitorId,
      ipHash: input.fingerprint.ipHash,
      userAgent: input.fingerprint.userAgent
    })
    .returning({
      id: feedback.id,
      rating: feedback.rating,
      message: feedback.message,
      createdAt: feedback.createdAt
    });

  return created!;
};

export const listFeedback = async (query: AdminFeedbackListQuery) => {
  const limit = Math.min(Math.max(query.limit ?? FEEDBACK_DEFAULT_LIMIT, 1), FEEDBACK_MAX_LIMIT);
  const offset = Math.max(query.offset ?? 0, 0);

  const conditions = [];
  if (query.rating !== undefined) {
    conditions.push(eq(feedback.rating, query.rating));
  }
  if (query.hasMessage === true) {
    conditions.push(isNotNull(feedback.message));
  } else if (query.hasMessage === false) {
    conditions.push(isNull(feedback.message));
  }
  if (query.search?.trim()) {
    const escaped = query.search.trim().replace(/[\\%_]/g, '\\$&');
    conditions.push(ilike(feedback.message, `%${escaped}%`));
  }

  const where = conditions.length ? and(...conditions) : undefined;

  return db.transaction(
    async (tx) => {
      const [totalRow] = await tx.select({ count: count() }).from(feedback).where(where);
      const items = await tx
        .select({
          id: feedback.id,
          rating: feedback.rating,
          message: feedback.message,
          createdAt: feedback.createdAt
        })
        .from(feedback)
        .where(where)
        .orderBy(desc(feedback.createdAt), desc(feedback.id))
        .limit(limit)
        .offset(offset);

      return {
        items,
        total: totalRow?.count ?? 0,
        limit,
        offset
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
};

export const getFeedbackSummary = async () => {
  const rows = await db
    .select({
      rating: feedback.rating,
      count: sql<number>`count(*)::int`,
      withMessage: sql<number>`count(${feedback.message})::int`
    })
    .from(feedback)
    .groupBy(feedback.rating);

  const countsByRating = new Map<number, number>();
  let total = 0;
  let withMessage = 0;
  let ratingSum = 0;

  for (const row of rows) {
    const bucketCount = Number(row.count) || 0;
    const bucketWithMessage = Number(row.withMessage) || 0;
    countsByRating.set(row.rating, bucketCount);
    total += bucketCount;
    withMessage += bucketWithMessage;
    ratingSum += row.rating * bucketCount;
  }

  const averageRating = total > 0 ? Math.round((ratingSum / total) * 10) / 10 : null;
  const distribution = [5, 4, 3, 2, 1].map((rating) => ({
    rating,
    count: countsByRating.get(rating) ?? 0
  }));

  return {
    total,
    withMessage,
    averageRating,
    distribution
  };
};
