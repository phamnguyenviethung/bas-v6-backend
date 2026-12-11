import { beforeEach, expect, test } from 'bun:test';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import db from '@/lib/db/orm';
import { moderationModule } from '@/modules/confession/moderation.module';
import { confessionModule } from '@/modules/confession/confession.module';
import { getModerationSummary, listConfessions } from '@/modules/confession/confession.service';
import { pendingInsightsQuery } from '@/modules/confession/pending-insights.service';
import { dbState, loggerMock, resetDbState } from '../setup';
const row = () => ({
  id: 'c1',
  content: 'Test confession '.repeat(10),
  status: 'pending',
  mediaCount: 0,
  visitorId: null,
  ipHash: null,
  userAgent: null,
  createdAt: new Date('2026-11-03T00:00:00Z'),
  updatedAt: new Date('2026-11-03T00:00:00Z'),
  media: []
});
const call = (path: string, method = 'GET', body?: unknown, role: string | null = 'staff') =>
  moderationModule.handle(
    new Request('http://localhost/admin/confessions' + path, {
      method,
      headers: {
        ...(role ? { 'x-test-auth': 'ok', 'x-test-role': role } : {}),
        ...(body ? { 'content-type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    })
  );
beforeEach(() => {
  resetDbState();
  loggerMock.info.mockClear();
});
test('all moderation routes reject anonymous visitors and non-staff accounts', async () => {
  for (const role of [null, 'user'])
    for (const [path, method, body] of [
      ['/', 'GET'],
      ['/summary', 'GET'],
      ['/analytics', 'GET'],
      ['/pending-insights', 'GET'],
      ['/c1', 'GET'],
      ['/c1/history', 'GET'],
      ['/c1/status', 'PATCH', { status: 'hidden' }],
      ['/approve', 'POST', { ids: ['c1'] }]
    ] as const) {
      expect((await call(path, method, body, role)).status).toBe(role ? 403 : 401);
    }
});
test('batch approval updates only pending rows and records one transition for every selected post', async () => {
  dbState.updateRows = [{ id: 'c1' }, { id: 'c2' }];
  const response = await call('/approve', 'POST', { ids: ['c1', 'c2'] });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ approvedIds: ['c1', 'c2'] });
  const filter = new PgDialect().sqlToQuery(dbState.updateWhere as SQL);
  expect(filter.params).toEqual(['c1', 'c2', 'pending']);
  expect(dbState.updatedConfession).toEqual({ status: 'published' });
  expect(dbState.insertedHistory).toHaveLength(2);
  for (const [i, id] of ['c1', 'c2'].entries())
    expect(dbState.insertedHistory[i]).toMatchObject({
      confessionId: id,
      fromStatus: 'pending',
      toStatus: 'published',
      changedBy: 'test-user'
    });
  expect(loggerMock.info).toHaveBeenCalledWith('cfs.mod.approve count=%s ids=%s by=%s', 2, 'c1,c2', 'test-user');
});
test('invalid batches cannot write and stale selections are rejected before audit insertion', async () => {
  for (const ids of [[], ['c1', 'c1'], [''], Array.from({ length: 21 }, (_, i) => `c${i}`)])
    expect((await call('/approve', 'POST', { ids })).status).toBe(422);
  expect(dbState.updatedConfession).toBeNull();
  dbState.updateRows = [{ id: 'c1' }];
  expect((await call('/approve', 'POST', { ids: ['c1', 'stale'] })).status).toBe(409);
  expect(dbState.insertedHistory).toHaveLength(0);
});
test('a single status edit refuses to overwrite a concurrent moderation decision', async () => {
  dbState.findFirst = row();
  dbState.updateRows = [];
  expect((await call('/c1/status', 'PATCH', { status: 'hidden' })).status).toBe(409);
  expect(dbState.insertedHistory).toHaveLength(0);
});
test('staff and admins can browse every status without changing the published-only public feed', async () => {
  dbState.findMany = [row()];
  expect((await call('/?status=pending&search=hello', 'GET', undefined, 'staff')).status).toBe(200);
  expect((await call('/', 'GET', undefined, 'admin')).status).toBe(200);
  await listConfessions({});
  let options = (db.query.confessions.findMany as any).mock.calls.at(-1)[0];
  expect(new PgDialect().sqlToQuery(options.where).params).toContain('published');
  await listConfessions({ moderation: {} });
  options = (db.query.confessions.findMany as any).mock.calls.at(-1)[0];
  expect(options.where).toBeUndefined();
  await listConfessions({ visitorId: 'v1' });
  options = (db.query.confessions.findMany as any).mock.calls.at(-1)[0];
  expect(new PgDialect().sqlToQuery(options.where).sql).toContain('"hidden_from_mine_at" is null');
  await listConfessions({ moderation: { status: 'published' } });
  options = (db.query.confessions.findMany as any).mock.calls.at(-1)[0];
  expect(new PgDialect().sqlToQuery(options.where).sql).not.toContain('hidden_from_mine_at');
  await listConfessions({ moderation: { status: 'hidden', search: ' query%_ ' } });
  options = (db.query.confessions.findMany as any).mock.calls.at(-1)[0];
  const params = new PgDialect().sqlToQuery(options.where).params;
  expect(params).toContain('hidden');
  expect(params).toContain('%query\\%\\_%');
  await listConfessions({ moderation: { search: '  ' } });
});
test('summary returns real totals and handles an empty database', async () => {
  dbState.selectRows = [{ total: 8, pending: 2, published: 3, hidden: 2, rejected: 1 }];
  const response = await call('/summary');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(dbState.selectRows[0]);
  dbState.selectRows = [];
  expect(await getModerationSummary()).toEqual({ total: 0, pending: 0, published: 0, hidden: 0, rejected: 0 });
});
test('moderation opens unpublished posts, records actor/reason, and exposes history', async () => {
  dbState.findFirst = row();
  expect((await call('/c1')).status).toBe(200);
  const updated = await call('/c1/status', 'PATCH', { status: 'hidden', reason: 'Contains personal information' });
  expect(updated.status).toBe(200);
  expect(dbState.updatedConfession.status).toBe('hidden');
  expect(dbState.insertedHistory.at(-1).changedBy).toBe('test-user');
  dbState.historyRows = [
    {
      id: 'h1',
      confessionId: 'c1',
      fromStatus: 'pending',
      toStatus: 'hidden',
      changedBy: 'test-user',
      reason: 'Review',
      createdAt: new Date()
    }
  ];
  expect((await call('/c1/history')).status).toBe(200);
});
test('validation, missing posts and service errors are surfaced', async () => {
  expect((await call('/?status=unknown')).status).toBe(422);
  expect((await call('/c1/status', 'PATCH', { status: 'not-real' })).status).toBe(422);
  expect((await call('/missing')).status).toBe(404);
  dbState.findManyError = new Error('failed');
  expect((await call('/')).status).toBe(500);
});
test('legacy status and history routes also reject ordinary authenticated users', async () => {
  for (const method of ['GET', 'PATCH']) {
    const response = await confessionModule.handle(
      new Request(`http://localhost/confessions/c1/${method === 'GET' ? 'history' : 'status'}`, {
        method,
        headers: { 'x-test-auth': 'ok', 'x-test-role': 'user', 'content-type': 'application/json' },
        body: method === 'PATCH' ? JSON.stringify({ status: 'hidden' }) : undefined
      })
    );
    expect(response.status).toBe(403);
  }
});

test('analytics validates periods and responds with the aggregate model', async () => {
  const zero = { published: 0, hidden: 0, rejected: 0 };
  dbState.analytics = {
    generatedAt: '2026-11-04T05:00:00Z',
    period: { days: 7, startDate: '2026-10-29', endDate: '2026-11-04' },
    snapshot: { total: 0, pending: 0, overdue: 0, ...zero },
    totals: { submitted: 0, processed: 0, withMedia: 0 },
    personal: { processed: 0, ...zero },
    daily: [],
    pendingAge: [],
    hourlySubmissions: [],
    categories: { periodUncategorized: 0, totalUncategorized: 0, items: [] }
  };
  for (const path of [
    '/analytics',
    '/analytics?days=1',
    '/analytics?days=7',
    '/analytics?days=15',
    '/analytics?days=30',
    '/analytics?days=90'
  ]) {
    const response = await call(path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(dbState.analytics);
  }
  expect((await call('/analytics?days=invalid')).status).toBe(422);
});

test('pending insights respond with category counts and are not shadowed by the id route', async () => {
  dbState.insights = {
    total: 3,
    overdue: 1,
    withMedia: 2,
    uncategorized: 1,
    oldestAt: '2026-11-02T10:00:00Z',
    categories: [
      { id: 'a', name: 'Tình cảm', isActive: true, icon: 'heart', color: '#e11d48', style: 'soft', count: 2 }
    ]
  };
  const response = await call('/pending-insights');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(dbState.insights);
});

test('pending insights query only reads pending confessions and their category links', () => {
  const { sql: text } = new PgDialect().sqlToQuery(pendingInsightsQuery(new Date('2026-11-04T05:00:00Z')));
  expect(text).toContain("c.status = 'pending'");
  expect(text).toContain('confession_category_links');
  expect(text).toContain('cat.icon');
  expect(text).toContain('cat.color');
  expect(text).toContain('cat.style');
  expect(text).toContain("interval '24 hours'");
  expect(text).not.toMatch(/\b(insert|update|delete)\b/i);
});
