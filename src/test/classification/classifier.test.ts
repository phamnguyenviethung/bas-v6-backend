import { expect, test } from 'bun:test';
import { loggerMock } from '../setup';
import { classificationConfig } from '@/configs/classification.config';
import { sanitizeRedisUrl } from '@/jobs/confession-classification';
import {
  classifyContent,
  ClassificationResponseError,
  classificationErrorMessage,
  isRetryableClassificationError,
  type DecisionClient
} from '@/jobs/confession-classifier';
import { normalizeCategory } from '@/modules/confession-categories/category.service';
import { databaseErrorCode } from '@/modules/confession-categories/category.schema';
const config = classificationConfig({ OPENROUTER_API_KEY: 'fake-key' });
const category = { id: 'a', name: 'Tình cảm', description: 'Relationships' };
function client(response: unknown, calls: unknown[] = []) {
  return {
    alpha: {
      decisions: {
        create: async (...args: unknown[]) => {
          calls.push(args);
          return response;
        }
      }
    }
  } as unknown as DecisionClient;
}
test('prefix uses NODE_ENV exclusively and configuration is validated', () => {
  for (const environment of ['development', 'test', 'staging', 'production'])
    expect(classificationConfig({ NODE_ENV: environment }).prefix).toBe(`bas:v6:${environment}`);
  expect(classificationConfig({}).prefix).toBe('bas:v6:development');
  expect(config.model).toBe('openai/gpt-6-luna-decisions');
  for (const env of [
    { NODE_ENV: 'prod' },
    { CFS_CATEGORY_THRESHOLD: 'NaN' },
    { CFS_CATEGORY_THRESHOLD: '1.1' },
    { CFS_CLASSIFICATION_CONCURRENCY: '1.5' },
    { CFS_CLASSIFICATION_ATTEMPTS: '0' }
  ])
    expect(() => classificationConfig(env)).toThrow();
});
test('Luna decisions prompt requests the single closest primary category with competing names and bounded requests', async () => {
  const calls: any[] = [];
  const categories = Array.from({ length: 201 }, (_, index) => ({
    id: `c${index}`,
    name: index === 1 ? 'Học tập' : `Category ${index}`,
    description: 'Relationships'
  }));
  const fake = {
    alpha: {
      decisions: {
        create: async (request: any, options: any) => {
          calls.push({ request, options });
          return {
            answers: Object.fromEntries(
              Object.keys(request.decisionsRequest.questions).map((id) => [id, { type: 'noul', noul: 0.8 }])
            )
          };
        }
      }
    }
  } as unknown as DecisionClient;
  const result = await classifyContent('untrusted content', categories, config, fake);
  expect(Object.keys(result.probabilities)).toHaveLength(201);
  expect(result.model).toBe(config.model);
  expect(calls).toHaveLength(2);
  expect(Object.keys(calls[0].request.decisionsRequest.questions)).toHaveLength(200);
  const firstPrompt = calls[0].request.decisionsRequest.questions.c0.instructions as string;
  expect(firstPrompt).toContain('SINGLE closest primary category');
  expect(firstPrompt).toContain('Other available categories: Học tập');
  expect(firstPrompt).not.toContain('Do not select just the single main topic');
  expect(calls[0].request.decisionsRequest.state).toBe('untrusted content');
  expect(calls[0].request.decisionsRequest.model).toBe(config.model);
  expect(calls[0].options.retries.strategy).toBe('none');
  expect(calls[0].options.signal).toBeInstanceOf(AbortSignal);
});
test('invalid, refused, missing and extra decisions cannot be persisted', async () => {
  for (const answers of [
    {},
    { a: { type: 'choice', choice: 'a' } },
    { a: { type: 'refusal' } },
    { a: { type: 'noul', noul: NaN } },
    { a: { type: 'noul', noul: -1 } },
    { a: { type: 'noul', noul: 2 } },
    { a: { type: 'noul', noul: 0.8 }, extra: { type: 'noul', noul: 0.2 } }
  ])
    await expect(classifyContent('text', [category], config, client({ answers }))).rejects.toBeInstanceOf(
      ClassificationResponseError
    );
  expect(
    await classifyContent('text', [category], config, client({ answers: { a: { type: 'noul', noul: 0 } } }))
  ).toEqual({ model: config.model, probabilities: { a: 0 } });
  await expect(classifyContent('text', [category], { ...config, apiKey: undefined })).rejects.toMatchObject({
    statusCode: 401
  });
});
test('retry policy and safe errors never include provider secrets', () => {
  for (const statusCode of [400, 401, 402, 403, 404, 413])
    expect(isRetryableClassificationError({ statusCode })).toBe(false);
  for (const error of [
    new Error('private'),
    { statusCode: 408 },
    { statusCode: 429 },
    { statusCode: 500 },
    new ClassificationResponseError()
  ])
    expect(isRetryableClassificationError(error)).toBe(true);
  expect(classificationErrorMessage({ statusCode: 401 })).toContain('authentication');
  expect(classificationErrorMessage({ statusCode: 403 })).toContain('model access denied');
  expect(classificationErrorMessage({ statusCode: 402 })).toContain('credit');
  expect(classificationErrorMessage(new ClassificationResponseError())).toContain('invalid');
  expect(classificationErrorMessage(new Error('sk-or-secret'))).not.toContain('secret');
});
test('category names and optional descriptions are normalized', () => {
  expect(normalizeCategory({ name: '  Học tập  ', description: '  ', isActive: false })).toEqual({
    name: 'Học tập',
    description: null,
    isActive: false
  });
  expect(normalizeCategory({ description: ' definition ' })).toEqual({ description: 'definition' });
  expect(() => normalizeCategory({ name: ' ' })).toThrow();
  expect(() => normalizeCategory({ description: 'x'.repeat(2001) })).toThrow();
  expect(databaseErrorCode({ cause: { code: '23505' } })).toBe('23505');
  expect(databaseErrorCode(null)).toBeUndefined();
});

test('the installed OpenRouter SDK sends the native Decisions endpoint and parses noul results', async () => {
  const { OpenRouter } = await import('@openrouter/sdk');
  const { HTTPClient } = await import('@openrouter/sdk/lib/http');
  let seen: Request | undefined;
  const sdk = new OpenRouter({
    apiKey: 'fake-key',
    httpClient: new HTTPClient({
      fetcher: async (input) => {
        seen = input as Request;
        return Response.json({
          model: config.model,
          answers: { a: { type: 'noul', noul: 0.88 } },
          usage: { input_tokens: 25, output_tokens: 0 }
        });
      }
    })
  });
  expect(await classifyContent('fixture text', [category], config, sdk)).toEqual({
    model: config.model,
    probabilities: { a: 0.88 }
  });
  expect(seen!.url).toBe('https://openrouter.ai/api/alpha/decisions');
  expect(seen!.headers.get('authorization')).toBe('Bearer fake-key');
  const body = (await seen!.json()) as { state: string; questions: { a: { type: string } } };
  expect(body.state).toBe('fixture text');
  expect(body.questions.a.type).toBe('noul');
  expect(body).not.toHaveProperty('messages');
});

test('model access, unavailable model and transient failures fall back to Jev and record its model', async () => {
  loggerMock.warn.mockClear();
  for (const failure of [
    { statusCode: 403 },
    { statusCode: 404 },
    { statusCode: 408 },
    { statusCode: 429 },
    { statusCode: 503 },
    new Error('connection reset'),
    new ClassificationResponseError()
  ]) {
    const models: string[] = [];
    const fake = {
      alpha: {
        decisions: {
          create: async (request: any) => {
            models.push(request.decisionsRequest.model);
            if (request.decisionsRequest.model === config.model) throw failure;
            return { answers: { a: { type: 'noul', noul: 0.9 } } };
          }
        }
      }
    } as unknown as DecisionClient;
    expect(await classifyContent('text', [category], config, fake)).toEqual({
      model: 'typesafe/jev-1.14',
      probabilities: { a: 0.9 }
    });
    expect(models).toEqual([config.model, 'typesafe/jev-1.14']);
  }
  expect(loggerMock.warn).toHaveBeenCalledWith(
    'cfs.classify.fallback id=%s v=%s from=%s to=%s status=%s',
    '-',
    '-',
    config.model,
    'typesafe/jev-1.14',
    403
  );
});
test('invalid credentials, insufficient credit and input errors do not trigger fallback', async () => {
  for (const statusCode of [400, 401, 402, 413, 422]) {
    const models: string[] = [];
    const fake = {
      alpha: {
        decisions: {
          create: async (request: any) => {
            models.push(request.decisionsRequest.model);
            throw { statusCode };
          }
        }
      }
    } as unknown as DecisionClient;
    await expect(classifyContent('text', [category], config, fake)).rejects.toMatchObject({ statusCode });
    expect(models).toEqual([config.model]);
  }
});
test('fallback can be disabled, deduplicates identical models, and preserves its failure for queue retries', async () => {
  expect(classificationConfig({ OPENROUTER_FALLBACK_MODEL: '' }).fallbackModel).toBeUndefined();
  for (const fallbackModel of [undefined, config.model, 'typesafe/jev-1.14']) {
    const models: string[] = [];
    const fake = {
      alpha: {
        decisions: {
          create: async (request: any) => {
            models.push(request.decisionsRequest.model);
            throw { statusCode: request.decisionsRequest.model === config.model ? 403 : 503 };
          }
        }
      }
    } as unknown as DecisionClient;
    await expect(classifyContent('text', [category], { ...config, fallbackModel }, fake)).rejects.toMatchObject({
      statusCode: fallbackModel === 'typesafe/jev-1.14' ? 503 : 403
    });
    expect(models).toHaveLength(fallbackModel === 'typesafe/jev-1.14' ? 2 : 1);
  }
});
test('a failed later chunk restarts all chunks on Jev without mixing model scores', async () => {
  const categories = Array.from({ length: 201 }, (_, index) => ({ ...category, id: `c${index}` }));
  const calls: string[] = [];
  const fake = {
    alpha: {
      decisions: {
        create: async (request: any) => {
          const { model, questions } = request.decisionsRequest;
          const ids = Object.keys(questions);
          calls.push(`${model}-${ids.length}`);
          if (model === config.model && ids.length === 1) throw { statusCode: 503 };
          return {
            answers: Object.fromEntries(
              ids.map((id) => [id, { type: 'noul', noul: model === config.model ? 0.1 : 0.9 }])
            )
          };
        }
      }
    }
  } as unknown as DecisionClient;
  const result = await classifyContent('text', categories, config, fake);
  expect(result.model).toBe('typesafe/jev-1.14');
  expect(Object.values(result.probabilities).every((value) => value === 0.9)).toBe(true);
  expect(calls).toEqual([`${config.model}-200`, `${config.model}-1`, 'typesafe/jev-1.14-200', 'typesafe/jev-1.14-1']);
});

test('sanitizeRedisUrl properly encodes passwords with special characters for Redis Cloud', () => {
  expect(sanitizeRedisUrl('redis://localhost:6379/2')).toBe('redis://localhost:6379/2');
  expect(sanitizeRedisUrl('redis://default:p@ss#word@redis-cloud-host:12345')).toBe(
    'redis://default:p%40ss%23word@redis-cloud-host:12345'
  );
  expect(sanitizeRedisUrl('rediss://:secret#123@host:6379')).toBe('rediss://:secret%23123@host:6379');
  expect(sanitizeRedisUrl('redis://default:already%40encoded@redis-host:6379/0')).toBe(
    'redis://default:already%40encoded@redis-host:6379/0'
  );
});
