import { afterEach, expect, test } from 'bun:test';
import { highlightConfig } from '@/configs/highlight.config';
import {
  highlightContent,
  saveHighlight,
  sanitizeHighlights,
  withAiHighlights,
  type HighlightClient
} from '@/modules/confession/ai-highlight.service';
import { setFeatureDb } from '../setup';

const content = 'Mình thích bạn Lan, số 0901234567. Mai thi môn Toán nên lo lắm.';
const config = highlightConfig({ OPENROUTER_API_KEY: 'fake-key' });

function client(responses: (unknown | Error)[], models: string[] = []) {
  return {
    chat: {
      send: async (request: { chatRequest: { model: string } }) => {
        models.push(request.chatRequest.model);
        const next = responses.shift();
        if (next instanceof Error) throw next;
        return { choices: [{ message: { content: JSON.stringify(next) } }] };
      }
    }
  } as unknown as HighlightClient;
}

test('config defaults to luna with gemini flash lite fallback', () => {
  expect(config.model).toBe('openai/gpt-6-luna');
  expect(config.fallbackModel).toBe('google/gemini-2.5-flash-lite');
  expect(highlightConfig({ OPENROUTER_HIGHLIGHT_FALLBACK_MODEL: ' ' }).fallbackModel).toBeUndefined();
  expect(() => highlightConfig({ CFS_HIGHLIGHT_TIMEOUT_MS: '5' })).toThrow();
});

test('sanitize drops text missing from content, overlaps, and bad kinds, and sorts by position', () => {
  const result = sanitizeHighlights(content, {
    summary: '  Tóm tắt  ',
    highlights: [
      { text: 'Mai thi môn Toán', kind: 'key', reason: 'ý chính' },
      { text: '0901234567', kind: 'sensitive', reason: 'SĐT' },
      { text: '0901234567', kind: 'sensitive', reason: 'trùng' },
      { text: 'số 0901', kind: 'sensitive', reason: 'chồng lấn' },
      { text: 'không có trong bài', kind: 'key', reason: 'bịa' },
      { text: 'Lan', kind: 'other', reason: 'sai kind' }
    ]
  });
  expect(result.summary).toBe('Tóm tắt');
  expect(result.highlights.map((item) => item.text)).toEqual(['0901234567', 'Mai thi môn Toán']);
});

test('sanitize tolerates malformed payloads and caps summary length', () => {
  expect(sanitizeHighlights(content, null)).toEqual({ summary: '', highlights: [] });
  expect(sanitizeHighlights(content, { summary: 'a'.repeat(500), highlights: 'x' }).summary).toHaveLength(300);
});

test('highlightContent uses the primary model and returns sanitized result', async () => {
  const models: string[] = [];
  const result = await highlightContent(
    content,
    config,
    client([{ summary: 'Bài tâm sự', highlights: [{ text: 'bạn Lan', kind: 'sensitive', reason: 'tên' }] }], models)
  );
  expect(models).toEqual(['openai/gpt-6-luna']);
  expect(result.summary).toBe('Bài tâm sự');
  expect(result.highlights).toHaveLength(1);
});

test('highlightContent falls back to gemini when the primary model fails', async () => {
  const models: string[] = [];
  const result = await highlightContent(
    content,
    config,
    client([Object.assign(new Error('down'), { statusCode: 503 }), { summary: 'Ổn', highlights: [] }], models)
  );
  expect(models).toEqual(['openai/gpt-6-luna', 'google/gemini-2.5-flash-lite']);
  expect(result.summary).toBe('Ổn');
  expect(result.model).toBe('google/gemini-2.5-flash-lite');
});

test('highlightContent does not fall back on auth failure or missing key', async () => {
  const models: string[] = [];
  await expect(
    highlightContent(content, config, client([Object.assign(new Error('auth'), { statusCode: 401 })], models))
  ).rejects.toThrow('auth');
  expect(models).toHaveLength(1);
  await expect(highlightContent(content, highlightConfig({}), client([]))).rejects.toThrow('Missing OpenRouter');
});

afterEach(() => setFeatureDb());

const saved = {
  confessionId: 'c1',
  summary: 'Tóm tắt',
  highlights: [{ text: 'Lan', kind: 'sensitive' as const, reason: 'tên' }],
  model: 'openai/gpt-6-luna',
  createdBy: 'u1',
  createdAt: new Date('2026-11-04T05:00:00Z'),
  updatedAt: new Date('2026-11-04T05:00:00Z')
};

test('saving a highlight upserts one row per confession so a later run overwrites it', async () => {
  const calls: { values?: any; conflict?: any } = {};
  setFeatureDb({
    insert: () => ({
      values: (values: unknown) => {
        calls.values = values;
        return {
          onConflictDoUpdate: (conflict: unknown) => {
            calls.conflict = conflict;
            return { returning: async () => [{ ...saved, ...(calls.values as object) }] };
          }
        };
      }
    })
  });
  const row = await saveHighlight('c1', 'u2', { summary: 'Mới', highlights: [], model: 'm' });
  expect(calls.values).toMatchObject({ confessionId: 'c1', summary: 'Mới', createdBy: 'u2', model: 'm' });
  expect(calls.conflict.set).toMatchObject({ summary: 'Mới', highlights: [], createdBy: 'u2', model: 'm' });
  expect(calls.conflict.set).not.toHaveProperty('confessionId');
  expect(calls.conflict.set).not.toHaveProperty('createdAt');
  expect(row.summary).toBe('Mới');
});

test('list enrichment attaches saved highlights with who generated them', async () => {
  const rows = [{ row: saved, nickname: ' Hung ', name: 'Nguyễn Hưng' }];
  setFeatureDb({
    select: () => ({ from: () => ({ leftJoin: () => ({ leftJoin: () => ({ where: async () => rows }) }) }) })
  });
  const [withSaved, without] = await withAiHighlights([{ id: 'c1' }, { id: 'c2' }]);
  expect(withSaved!.aiHighlight).toMatchObject({ summary: 'Tóm tắt', model: 'openai/gpt-6-luna', updatedBy: 'Hung' });
  expect(without!.aiHighlight).toBeNull();
  expect(await withAiHighlights([])).toEqual([]);
});

test('list enrichment never breaks the list when saved highlights cannot be read', async () => {
  setFeatureDb({
    select: () => {
      throw new Error('relation "confession_ai_highlights" does not exist');
    }
  });
  expect(await withAiHighlights([{ id: 'c1' }])).toEqual([{ id: 'c1', aiHighlight: null }]);
});
