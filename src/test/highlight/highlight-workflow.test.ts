import { afterEach, beforeEach, expect, test } from 'bun:test';
import { OpenRouter } from '@openrouter/sdk';
import { highlightConfession, highlightErrorMessage } from '@/modules/confession/ai-highlight.service';
import { moderationModule } from '@/modules/confession/moderation.module';
import { dbState, loggerMock, resetDbState, setFeatureDb } from '../setup';

const originalChat = Object.getOwnPropertyDescriptor(OpenRouter.prototype, 'chat')!;
const originalKey = process.env.OPENROUTER_API_KEY;
const originalFallback = process.env.OPENROUTER_HIGHLIGHT_FALLBACK_MODEL;
let failure: Error | undefined;
let requests = 0;
let actor: { nickname: string | null; name: string | null } | undefined;
let persisted: Record<string, unknown> | undefined;

beforeEach(() => {
  resetDbState();
  loggerMock.info.mockClear();
  loggerMock.warn.mockClear();
  failure = undefined;
  requests = 0;
  actor = { nickname: ' Mây ', name: 'Người duyệt' };
  persisted = undefined;
  process.env.OPENROUTER_API_KEY = 'workflow-test-key';
  process.env.OPENROUTER_HIGHLIGHT_FALLBACK_MODEL = '';
  dbState.findFirst = {
    id: 'c1',
    content: 'Lời nhắn gửi cộng đồng BAS.',
    status: 'pending',
    mediaCount: 0,
    visitorId: null,
    ipHash: null,
    userAgent: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    media: []
  };
  Object.defineProperty(OpenRouter.prototype, 'chat', {
    configurable: true,
    get: () => ({
      send: async () => {
        requests++;
        if (failure) throw failure;
        return {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: 'Lời nhắn cho BAS',
                  highlights: [{ text: 'cộng đồng BAS', kind: 'key', reason: 'Người nhận' }]
                })
              }
            }
          ]
        };
      }
    })
  });
  setFeatureDb({
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        persisted = values;
        return { onConflictDoUpdate: () => ({ returning: async () => [values] }) };
      }
    }),
    select: () => ({ from: () => ({ leftJoin: () => ({ where: async () => (actor ? [actor] : []) }) }) })
  });
});
afterEach(() => {
  Object.defineProperty(OpenRouter.prototype, 'chat', originalChat);
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalKey;
  if (originalFallback === undefined) delete process.env.OPENROUTER_HIGHLIGHT_FALLBACK_MODEL;
  else process.env.OPENROUTER_HIGHLIGHT_FALLBACK_MODEL = originalFallback;
  setFeatureDb();
  resetDbState();
});

test('highlight workflow persists the generated result and resolves the current actor name', async () => {
  const result = await highlightConfession('c1', 'reviewer');
  expect(result).toMatchObject({
    summary: 'Lời nhắn cho BAS',
    updatedBy: 'Mây',
    highlights: [{ text: 'cộng đồng BAS', kind: 'key', reason: 'Người nhận' }]
  });
  expect(result.updatedAt).toBeInstanceOf(Date);
  expect(persisted).toMatchObject({ confessionId: 'c1', createdBy: 'reviewer' });
  expect(loggerMock.info).toHaveBeenCalledWith(
    'cfs.mod.highlight id=%s model=%s count=%s by=%s',
    'c1',
    expect.any(String),
    1,
    'reviewer'
  );
  actor = { nickname: ' ', name: 'Người duyệt' };
  expect((await highlightConfession('c1', 'reviewer')).updatedBy).toBe('Người duyệt');
  actor = undefined;
  expect((await highlightConfession('c1', 'deleted-actor')).updatedBy).toBeNull();
});

test('highlight workflow maps provider failures and never persists a failed result', async () => {
  for (const [statusCode, message] of [
    [401, 'AI authentication failed'],
    [402, 'AI credit limit reached'],
    [403, 'AI model access denied; check provider and project permissions'],
    [503, 'AI highlight failed; try again later']
  ] as const) {
    failure = Object.assign(new Error('Provider failure'), { statusCode });
    await expect(highlightConfession('c1', 'reviewer')).rejects.toMatchObject({ status: 502, message });
    expect(loggerMock.warn).toHaveBeenCalledWith(
      'cfs.mod.highlight_failed id=%s by=%s error=%s',
      'c1',
      'reviewer',
      message
    );
    expect(persisted).toBeUndefined();
  }
  expect(highlightErrorMessage(null)).toBe('AI highlight failed; try again later');
});

test('staff can generate a saved highlight through the moderation route; missing posts never invoke AI', async () => {
  const request = (id: string) =>
    new Request(`http://localhost/admin/confessions/${id}/ai-highlight`, {
      method: 'POST',
      headers: { 'x-test-auth': 'ok', 'x-test-role': 'staff' }
    });
  const response = await moderationModule.handle(request('c1'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ summary: 'Lời nhắn cho BAS', updatedBy: 'Mây' });
  expect(requests).toBe(1);
  dbState.findFirst = undefined;
  expect((await moderationModule.handle(request('missing'))).status).toBe(404);
  expect(requests).toBe(1);
});
