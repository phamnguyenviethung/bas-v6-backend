import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Elysia } from 'elysia';
import openapi from '@elysia/openapi';
import { PgDialect } from 'drizzle-orm/pg-core';
import { resetDbState, setFeatureDb } from '../setup';
import { feedback } from '@/lib/db/schema/feedback-schema';
import { FEEDBACK_MESSAGE_MAX, FEEDBACK_RATE_LIMIT } from '@/modules/feedback/feedback.constants';
import { feedbackModule } from '@/modules/feedback/feedback.module';
import { createFeedback, FeedbackError, getFeedbackSummary, listFeedback } from '@/modules/feedback/feedback.service';

const dialect = new PgDialect();
const now = new Date('2026-12-07T10:00:00.000Z');

let rateLimitCount = 0;
let listItems: { id: string; rating: number; message: string | null; createdAt: Date }[] = [];
let listTotal = 0;
let summaryRows: { rating: number; count: number; withMessage: number }[] = [];
let capturedInsert: Record<string, unknown> | null = null;
let capturedListWhere: unknown;
let capturedListLimit: number | undefined;
let capturedListOffset: number | undefined;

function buildSelect(cols: Record<string, unknown>) {
  let whereCond: unknown;
  const builder: any = {
    from: (_table: unknown) => builder,
    where: (cond: unknown) => {
      whereCond = cond;
      return builder;
    },
    orderBy: () => {
      capturedListWhere = whereCond;
      return builder;
    },
    limit: (value: number) => {
      capturedListLimit = value;
      return builder;
    },
    offset: (value: number) => {
      capturedListOffset = value;
      return Promise.resolve(listItems);
    },
    groupBy: () => Promise.resolve(summaryRows),
    then: (resolve: (value: any) => void, reject: (err: unknown) => void) => {
      if ('rating' in cols && 'message' in cols) {
        capturedListWhere = whereCond;
        return Promise.resolve(listItems).then(resolve, reject);
      }
      if ('count' in cols) {
        const isListCount = Object.keys(cols).length === 1 && whereCond === capturedListWhere;
        if (whereCond && !('withMessage' in cols)) {
          const sqlText = dialect.sqlToQuery(whereCond as any).sql;
          if (sqlText.includes('"feedback"."created_at" >=') && !isListCount) {
            return Promise.resolve([{ count: rateLimitCount }]).then(resolve, reject);
          }
        }
        return Promise.resolve([{ count: listTotal }]).then(resolve, reject);
      }
      return Promise.resolve([]).then(resolve, reject);
    }
  };
  return builder;
}

beforeEach(() => {
  resetDbState();
  rateLimitCount = 0;
  listItems = [];
  listTotal = 0;
  summaryRows = [];
  capturedInsert = null;
  capturedListWhere = undefined;
  capturedListLimit = undefined;
  capturedListOffset = undefined;

  setFeatureDb({
    select: (cols: Record<string, unknown>) => buildSelect(cols),
    insert: (table: unknown) => {
      expect(table).toBe(feedback);
      return {
        values: (vals: Record<string, unknown>) => {
          capturedInsert = vals;
          return {
            returning: async () => [
              {
                id: vals.id,
                rating: vals.rating,
                message: vals.message ?? null,
                createdAt: now
              }
            ]
          };
        }
      };
    }
  });
});

afterEach(() => {
  setFeatureDb(undefined);
});

const call = (path: string, init?: RequestInit) => feedbackModule.handle(new Request(`http://localhost${path}`, init));
const json = (res: Response): Promise<any> => res.json();

describe('feedback module', () => {
  test('OpenAPI publishes public POST /feedback and admin feedback routes', async () => {
    const app = new Elysia().use(openapi()).use(feedbackModule);
    const document = await json(await app.handle(new Request('http://localhost/openapi/json')));
    expect(document.paths['/feedback'].post.responses['201'].content['application/json'].schema.$ref).toBe(
      '#/components/schemas/PublicFeedback'
    );
    expect(document.paths['/admin/feedback/'].get.responses['200'].content['application/json'].schema.$ref).toBe(
      '#/components/schemas/AdminFeedbackPage'
    );
    expect(document.paths['/admin/feedback/summary'].get.responses['200'].content['application/json'].schema.$ref).toBe(
      '#/components/schemas/FeedbackSummary'
    );
  });

  test('POST /feedback stores trimmed message or null and never exposes tracking fields', async () => {
    const res1 = await call('/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.1', 'user-agent': 'ua-secret' },
      body: JSON.stringify({ rating: 5, message: '   Gửi bài rất mượt!   ', visitorId: 'vis-1' })
    });
    expect(res1.status).toBe(201);
    const body1 = await json(res1);
    expect(body1).toEqual({
      id: expect.any(String),
      rating: 5,
      message: 'Gửi bài rất mượt!',
      createdAt: now.toISOString()
    });
    expect(body1.visitorId).toBeUndefined();
    expect(body1.ipHash).toBeUndefined();
    expect(body1.userAgent).toBeUndefined();
    expect(capturedInsert).toMatchObject({
      rating: 5,
      message: 'Gửi bài rất mượt!',
      visitorId: 'vis-1',
      userAgent: 'ua-secret'
    });
    expect(typeof capturedInsert?.ipHash).toBe('string');

    const res2 = await call('/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rating: 4, message: '   \n  ' })
    });
    expect(res2.status).toBe(201);
    expect(await json(res2)).toMatchObject({ rating: 4, message: null });
    expect(capturedInsert?.message).toBeNull();
  });

  test('POST /feedback rejects invalid rating, overly long message, and extra properties', async () => {
    for (const payload of [
      { rating: 0 },
      { rating: 6 },
      { rating: 4.5 },
      {},
      { rating: 5, message: 'x'.repeat(FEEDBACK_MESSAGE_MAX + 1) },
      { rating: 5, confessionId: 'should-not-accept' }
    ]) {
      const res = await call('/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload)
      });
      expect(res.status).toBe(422);
    }

    await expect(
      createFeedback({ rating: 0, fingerprint: { visitorId: null, ipHash: 'h', userAgent: null } })
    ).rejects.toBeInstanceOf(FeedbackError);
    await expect(
      createFeedback({
        rating: 5,
        message: 'x'.repeat(FEEDBACK_MESSAGE_MAX + 1),
        fingerprint: { visitorId: null, ipHash: 'h', userAgent: null }
      })
    ).rejects.toBeInstanceOf(FeedbackError);
  });

  test('POST /feedback maps FeedbackError and unexpected errors safely', async () => {
    setFeatureDb({
      select: () => ({
        from: () => ({
          where: async () => [{ count: 0 }]
        })
      }),
      insert: () => ({
        values: () => ({
          returning: async () => {
            throw new Error('database offline');
          }
        })
      })
    });

    const errRes = await call('/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rating: 5 })
    });
    expect(errRes.status).toBe(500);
    expect(await json(errRes)).toEqual({ message: 'Internal server error' });
  });

  test('POST /feedback returns 429 when rate limit is reached', async () => {
    rateLimitCount = FEEDBACK_RATE_LIMIT.max;
    const res = await call('/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rating: 5 })
    });
    expect(res.status).toBe(429);
  });

  test('GET /admin/feedback filters, searches, and paginates feedback items', async () => {
    listTotal = 1;
    listItems = [{ id: 'fb-1', rating: 5, message: 'Nhanh 100%_ok', createdAt: now }];

    const res = await call('/admin/feedback/?limit=10&offset=20&rating=5&hasMessage=true&search=100%25_ok', {
      headers: { 'x-test-auth': 'ok', 'x-test-permissions': 'feedback:read', 'x-test-super-admin': 'false' }
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      items: [{ id: 'fb-1', rating: 5, message: 'Nhanh 100%_ok', createdAt: now.toISOString() }],
      total: 1,
      limit: 10,
      offset: 20
    });
    expect(capturedListLimit).toBe(10);
    expect(capturedListOffset).toBe(20);
    const whereQuery = dialect.sqlToQuery(capturedListWhere as any);
    expect(whereQuery.params).toContain(5);
    expect(whereQuery.params).toContain('%100\\%\\_ok%');
    expect(whereQuery.sql).toContain('is not null');

    await listFeedback({ hasMessage: false });
    expect(dialect.sqlToQuery(capturedListWhere as any).sql).toContain('is null');
  });

  test('GET /admin/feedback/summary aggregates average and 5-to-1 distribution', async () => {
    expect(await getFeedbackSummary()).toEqual({
      total: 0,
      withMessage: 0,
      averageRating: null,
      distribution: [
        { rating: 5, count: 0 },
        { rating: 4, count: 0 },
        { rating: 3, count: 0 },
        { rating: 2, count: 0 },
        { rating: 1, count: 0 }
      ]
    });

    summaryRows = [
      { rating: 5, count: 3, withMessage: 2 },
      { rating: 4, count: 1, withMessage: 1 },
      { rating: 2, count: 1, withMessage: 0 }
    ];
    const res = await call('/admin/feedback/summary', {
      headers: { 'x-test-auth': 'ok', 'x-test-permissions': 'feedback:read', 'x-test-super-admin': 'false' }
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      total: 5,
      withMessage: 3,
      averageRating: 4.2,
      distribution: [
        { rating: 5, count: 3 },
        { rating: 4, count: 1 },
        { rating: 3, count: 0 },
        { rating: 2, count: 1 },
        { rating: 1, count: 0 }
      ]
    });
  });
});
