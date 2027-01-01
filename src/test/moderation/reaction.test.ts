import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ConfessionError } from '@/modules/confession/confession.service';
import { CONFESSION_REACTIONS } from '@/modules/confession/confession.constants';
import { moderationModule } from '@/modules/confession/moderation.module';
import { setReaction, withReactions } from '@/modules/confession/reaction.service';
import { dbState, loggerMock, resetDbState, setFeatureDb } from '../setup';

type Row = { confessionId: string; userId: string; reaction: string };
const rows: Row[] = [];
const calls: { inserted?: any; conflict?: any; deleted: boolean } = { deleted: false };

const driver = () => ({
  select: () => ({ from: () => ({ where: async () => rows }) }),
  insert: () => ({
    values: (values: Row) => {
      calls.inserted = values;
      return {
        onConflictDoUpdate: async (conflict: unknown) => {
          calls.conflict = conflict;
          const index = rows.findIndex((r) => r.confessionId === values.confessionId && r.userId === values.userId);
          if (index >= 0) rows[index] = { ...rows[index]!, reaction: values.reaction };
          else rows.push(values);
        }
      };
    }
  }),
  delete: () => ({
    where: async () => {
      calls.deleted = true;
      const index = rows.findIndex((r) => r.userId === 'u1');
      if (index >= 0) rows.splice(index, 1);
    }
  })
});

beforeEach(() => {
  resetDbState();
  loggerMock.info.mockClear();
  rows.length = 0;
  calls.inserted = undefined;
  calls.conflict = undefined;
  calls.deleted = false;
  dbState.findFirst = { id: 'c1' };
  setFeatureDb(driver());
});
afterEach(() => setFeatureDb());

const zero = Object.fromEntries(CONFESSION_REACTIONS.map((code) => [code, 0])) as Record<
  (typeof CONFESSION_REACTIONS)[number],
  number
>;

test('setting a reaction upserts on the confession/user key and returns fresh totals', async () => {
  rows.push({ confessionId: 'c1', userId: 'u2', reaction: 'love' });
  const summary = await setReaction('c1', 'u1', 'red_flag');
  expect(calls.inserted).toEqual({ confessionId: 'c1', userId: 'u1', reaction: 'red_flag' });
  expect(calls.conflict.set).toMatchObject({ reaction: 'red_flag' });
  expect(calls.conflict.set).not.toHaveProperty('confessionId');
  expect(summary).toEqual({ counts: { ...zero, red_flag: 1, love: 1 }, mine: 'red_flag' });
  expect(loggerMock.info).toHaveBeenCalledWith('cfs.mod.reaction id=%s reaction=%s by=%s', 'c1', 'red_flag', 'u1');
});

test('changing the emote moves the single vote instead of adding another', async () => {
  rows.push({ confessionId: 'c1', userId: 'u1', reaction: 'red_flag' });
  const summary = await setReaction('c1', 'u1', 'green_flag');
  expect(rows).toHaveLength(1);
  expect(summary).toEqual({ counts: { ...zero, green_flag: 1 }, mine: 'green_flag' });
});

test('null removes the caller reaction only', async () => {
  rows.push(
    { confessionId: 'c1', userId: 'u1', reaction: 'red_flag' },
    { confessionId: 'c1', userId: 'u2', reaction: 'yellow_flag' }
  );
  const summary = await setReaction('c1', 'u1', null);
  expect(calls.deleted).toBe(true);
  expect(summary).toEqual({ counts: { ...zero, yellow_flag: 1 }, mine: null });
  expect(loggerMock.info).toHaveBeenCalledWith('cfs.mod.reaction id=%s reaction=%s by=%s', 'c1', 'none', 'u1');
});

test('reacting to a missing confession is a 404 and writes nothing', async () => {
  dbState.findFirst = undefined;
  const error = await setReaction('nope', 'u1', 'red_flag').catch((e) => e);
  expect(error).toBeInstanceOf(ConfessionError);
  expect(error.status).toBe(404);
  expect(calls.inserted).toBeUndefined();
});

test('list enrichment gives each confession its own counts and my choice in one query', async () => {
  rows.push(
    { confessionId: 'c1', userId: 'u1', reaction: 'yellow_flag' },
    { confessionId: 'c1', userId: 'u2', reaction: 'yellow_flag' },
    { confessionId: 'c2', userId: 'u2', reaction: 'angry' }
  );
  const [c1, c2, c3] = await withReactions([{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }], 'u1');
  expect(c1!.reactions).toEqual({ counts: { ...zero, yellow_flag: 2 }, mine: 'yellow_flag' });
  expect(c2!.reactions).toEqual({ counts: { ...zero, angry: 1 }, mine: null });
  expect(c3!.reactions).toEqual({ counts: zero, mine: null });
  expect(await withReactions([], 'u1')).toEqual([]);
});

const put = (body: unknown, id = 'c1') =>
  moderationModule.handle(
    new Request(`http://localhost/admin/confessions/${id}/reaction`, {
      method: 'PUT',
      headers: { 'x-test-auth': 'ok', 'x-test-role': 'staff', 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
  );

test('PUT reaction accepts system emotes and null, and rejects anything else', async () => {
  const ok = await put({ reaction: 'love' });
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ counts: { ...zero, love: 1 }, mine: 'love' });
  expect((await put({ reaction: null })).status).toBe(200);
  for (const body of [{ reaction: 'party' }, {}]) expect((await put(body)).status).toBe(422);
  dbState.findFirst = undefined;
  expect((await put({ reaction: 'red_flag' }, 'missing')).status).toBe(404);
});

test('reaction route needs staff access', async () => {
  const response = await moderationModule.handle(
    new Request('http://localhost/admin/confessions/c1/reaction', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reaction: 'love' })
    })
  );
  expect(response.status).toBe(401);
});

test('opening a confession returns its reaction summary', async () => {
  dbState.findFirst = {
    id: 'c1',
    content: 'x'.repeat(120),
    status: 'published',
    mediaCount: 0,
    visitorId: null,
    ipHash: null,
    userAgent: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    media: [],
    categoryLinks: [],
    statusHistory: []
  };
  rows.push({ confessionId: 'c1', userId: 'test-user', reaction: 'green_flag' });
  const response = await moderationModule.handle(
    new Request('http://localhost/admin/confessions/c1', { headers: { 'x-test-auth': 'ok', 'x-test-role': 'staff' } })
  );
  expect(response.status).toBe(200);
  expect(((await response.json()) as { reactions: unknown }).reactions).toEqual({
    counts: { ...zero, green_flag: 1 },
    mine: 'green_flag'
  });
});
