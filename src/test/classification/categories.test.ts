import { afterEach, beforeEach, expect, test } from 'bun:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import { loggerMock, setFeatureDb, resetDbState } from '../setup';
import {
  confessionCategories as categories,
  confessionCategoryLinks as links,
  confessionClassificationTasks as tasks,
  confessions
} from '@/lib/db/schema';
import { categoryModule } from '@/modules/confession-categories/category.module';
import { moderationModule } from '@/modules/confession/moderation.module';
import { listCategories, saveCategory, deleteCategory } from '@/modules/confession-categories/category.service';
import {
  applyClassification,
  notifyClassification,
  presentClassification,
  replaceCategories,
  retryClassification,
  setClassificationEnqueuer,
  withClassifications
} from '@/modules/confession-categories/classification.service';
import { presentConfessionStatus } from '@/modules/confession/confession-presentation';
const now = new Date();
const category = {
  id: 'a',
  name: 'Tình cảm',
  description: null,
  icon: null,
  color: null,
  style: null,
  isActive: true,
  createdAt: now,
  updatedAt: now
};
let selected = new Map<unknown, any[]>();
let returned: any[];
let mutationError: unknown;
let writes: { operation: string; table: unknown; values?: any; conflict?: any; where?: any }[];
let locks: string[];
function query(rows: any[], write?: (typeof writes)[number]) {
  const result: any = {
    where: (where: any) => {
      if (write) write.where = where;
      return result;
    },
    orderBy: () => result,
    for: (strength: string) => {
      locks.push(strength);
      return result;
    },
    values: (values: any) => {
      if (write) write.values = values;
      return result;
    },
    set: (values: any) => {
      if (write) write.values = values;
      return result;
    },
    onConflictDoUpdate: (conflict: any) => {
      if (write) write.conflict = conflict;
      return result;
    },
    returning: () => result,
    then: (resolve: any, reject: any) =>
      write && mutationError
        ? Promise.reject(mutationError).then(resolve, reject)
        : Promise.resolve(rows).then(resolve, reject)
  };
  return result;
}
function mutate(operation: string, table: unknown) {
  const write = { operation, table };
  writes.push(write);
  return query(returned, write);
}
beforeEach(() => {
  resetDbState();
  loggerMock.info.mockClear();
  selected = new Map<unknown, any[]>([
    [confessions, [{ id: 'c' }]],
    [categories, [category]],
    [links, []],
    [tasks, []]
  ]);
  returned = [category];
  mutationError = undefined;
  writes = [];
  locks = [];
  setFeatureDb({
    select: () => ({ from: (table: unknown) => query(selected.get(table) ?? []) }),
    insert: (table: unknown) => mutate('insert', table),
    update: (table: unknown) => mutate('update', table),
    delete: (table: unknown) => mutate('delete', table)
  });
});
afterEach(() => {
  setFeatureDb();
  setClassificationEnqueuer(undefined);
});
const call = (method: string, path = '/', body?: unknown, role: string | null = 'admin') =>
  categoryModule.handle(
    new Request('http://localhost/admin/confession-categories' + path, {
      method,
      headers: {
        ...(role ? { 'x-test-auth': 'ok', 'x-test-role': role } : {}),
        ...(body ? { 'content-type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    })
  );
test('category API reads allow staff but writes require admin, anonymous requests are rejected', async () => {
  expect((await call('GET', '/', undefined, null)).status).toBe(401);
  expect((await call('GET', '/', undefined, 'user')).status).toBe(403);
  expect((await call('GET', '/', undefined, 'staff')).status).toBe(200);
  for (const [method, path, body] of [
    ['POST', '/', { name: 'test' }],
    ['PATCH', '/a', { isActive: false }],
    ['DELETE', '/a', undefined]
  ] as const)
    expect((await call(method, path, body, 'staff')).status).toBe(403);
  expect(writes).toHaveLength(0);
});
test('category CRUD uses typed routes, validation, case-insensitive conflict and restricted deletion errors', async () => {
  expect((await call('GET', '/?isActive=true&search=Tình')).status).toBe(200);
  expect(
    (await call('POST', '/', { name: 'Tình cảm', icon: 'heart', color: '#E11D48', style: 'gradient' })).status
  ).toBe(201);
  expect(writes.at(-1)?.values).toMatchObject({ icon: 'heart', color: '#e11d48', style: 'gradient' });
  expect((await call('PATCH', '/a', { isActive: false, icon: null, color: '', style: null })).status).toBe(200);
  expect(writes.at(-1)?.values).toMatchObject({ isActive: false, icon: null, color: null, style: null });
  expect((await call('DELETE', '/a')).status).toBe(200);
  expect((await call('PATCH', '/a', {})).status).toBe(422);
  expect((await call('POST', '/', { name: ' ' })).status).toBe(422);
  expect((await call('POST', '/', { name: 'Bad color', color: 'red' })).status).toBe(422);
  expect((await call('POST', '/', { name: 'Bad icon', icon: 'Icon Heart!' })).status).toBe(422);
  expect((await call('POST', '/', { name: 'Bad style', style: 'neon' })).status).toBe(422);
  await expect(saveCategory(undefined, { name: 'Bad style', style: 'neon' as any })).rejects.toMatchObject({
    status: 422
  });
  mutationError = { cause: { code: '23505' } };
  expect((await call('POST', '/', { name: 'test' })).status).toBe(409);
  mutationError = { code: '23503' };
  expect((await call('DELETE', '/a')).status).toBe(409);
  mutationError = undefined;
  returned = [];
  await expect(saveCategory('missing', { name: 'new' })).rejects.toMatchObject({ status: 404 });
  await expect(deleteCategory('missing')).rejects.toMatchObject({ status: 404 });
  expect(await listCategories()).toEqual({ categories: [category] });
});
test('manual category replacement locks the confession and fences earlier generations', async () => {
  await replaceCategories('c', ['a']);
  expect(locks).toEqual(['update', 'share']);
  expect(writes.find((write) => write.table === links && write.operation === 'insert')?.values).toEqual([
    { confessionId: 'c', categoryId: 'a' }
  ]);
  const replacement = writes.find((write) => write.table === tasks)!;
  expect(replacement.conflict.set.status).toBe('manual');
  expect(new PgDialect().sqlToQuery(replacement.conflict.set.version).sql).toContain('+ 1');
  expect(await replaceCategories('c', [])).toEqual({ success: true });
  await expect(replaceCategories('c', ['a', 'a'])).rejects.toMatchObject({ status: 422 });
  selected.set(categories, [{ ...category, isActive: false }]);
  await expect(replaceCategories('c', ['a'])).rejects.toMatchObject({ status: 422 });
  selected.set(links, [{ categoryId: 'a' }]);
  await replaceCategories('c', ['a']);
  selected.set(categories, []);
  await expect(replaceCategories('c', ['unknown'])).rejects.toMatchObject({ status: 422 });
  selected.set(confessions, []);
  await expect(replaceCategories('missing', [])).rejects.toMatchObject({ status: 404 });
});
test('retry creates a new generation or reuses a pending generation and tolerates unavailable Redis', async () => {
  const jobs: unknown[] = [];
  setClassificationEnqueuer(async (job) => {
    jobs.push(job);
  });
  returned = [{ confessionId: 'c', version: 2 }];
  expect(await retryClassification('c')).toEqual({ accepted: true });
  expect(jobs).toEqual([{ confessionId: 'c', version: 2 }]);
  selected.set(tasks, [{ status: 'processing', version: 3 }]);
  await retryClassification('c');
  expect(jobs[1]).toEqual({ confessionId: 'c', version: 3 });
  setClassificationEnqueuer(async () => {
    throw new Error('Redis unavailable');
  });
  notifyClassification({ confessionId: 'c', version: 3 });
  await Bun.sleep(0);
});
test('AI application picks the single highest active category >= threshold with deterministic ties and ignores superseded tasks', async () => {
  selected.set(tasks, [{ status: 'processing' }]);
  selected.set(categories, [category, { ...category, id: 'b' }]);
  await applyClassification({ confessionId: 'c', version: 2 }, { a: 0.72, b: 0.91 }, 0.7, 'luna');
  expect(writes.find((write) => write.table === links && write.operation === 'insert')?.values).toEqual([
    { confessionId: 'c', categoryId: 'b' }
  ]);
  expect(writes.find((write) => write.table === tasks)?.values.status).toBe('completed');
  expect(new PgDialect().sqlToQuery(writes.find((write) => write.table === tasks)!.where).params).toEqual(['c', 2]);
  expect(loggerMock.info).toHaveBeenCalledWith(
    'cfs.classify.done id=%s v=%s category=%s model=%s',
    'c',
    2,
    'Tình cảm(0.91)',
    'luna'
  );
  writes = [];
  await applyClassification({ confessionId: 'c', version: 2 }, { a: 0.85, b: 0.85 }, 0.7, 'luna');
  expect(writes.find((write) => write.table === links && write.operation === 'insert')?.values).toEqual([
    { confessionId: 'c', categoryId: 'a' }
  ]);
  writes = [];
  await applyClassification({ confessionId: 'c', version: 2 }, { a: 0.7 }, 0.7, 'luna');
  expect(writes.find((write) => write.table === links && write.operation === 'insert')?.values).toEqual([
    { confessionId: 'c', categoryId: 'a' }
  ]);
  writes = [];
  await applyClassification({ confessionId: 'c', version: 2 }, { a: 0.69 }, 0.7, 'luna');
  expect(writes.some((write) => write.table === links && write.operation === 'insert')).toBe(false);
  expect(writes.find((write) => write.table === tasks)?.values.status).toBe('completed');
  writes = [];
  await applyClassification({ confessionId: 'c', version: 2 }, {}, 0.7, 'luna');
  expect(writes.find((write) => write.table === tasks)?.values.status).toBe('skipped');
  expect(loggerMock.info).toHaveBeenCalledWith('cfs.classify.skipped id=%s v=%s reason=no_active_categories', 'c', 2);
  writes = [];
  selected.set(tasks, [{ status: 'manual' }]);
  await applyClassification({ confessionId: 'c', version: 1 }, { a: 1 }, 0.7, 'luna');
  expect(writes).toHaveLength(0);
  expect(loggerMock.info).toHaveBeenCalledWith('cfs.classify.ignored id=%s v=%s reason=stale', 'c', 1);
  selected.set(tasks, []);
  await applyClassification({ confessionId: 'c', version: 1 }, { a: 1 }, 0.7, 'luna');
  expect(writes).toHaveLength(0);
});
test('category and task presentation exposes summaries and safe classification metadata', async () => {
  const row = presentConfessionStatus({
    id: 'c',
    status: 'pending',
    categoryLinks: [
      { category: { ...category, icon: 'heart', color: '#e11d48', style: 'soft', description: 'private AI prompt' } }
    ]
  });
  expect(row.categories).toEqual([
    { id: 'a', name: category.name, isActive: true, icon: 'heart', color: '#e11d48', style: 'soft' }
  ]);
  expect(row).not.toHaveProperty('categoryLinks');
  expect(presentClassification().status).toBe('unclassified');
  expect(presentClassification({ status: 'manual' } as any).source).toBe('manual');
  selected.set(tasks, [{ confessionId: 'c', status: 'completed', model: 'luna', probabilities: { private: 1 } }]);
  expect((await withClassifications([{ id: 'c' }]))[0]?.classification.source).toBe('ai');
  expect(JSON.stringify(await withClassifications([{ id: 'c' }]))).not.toContain('probabilities');
  expect(await withClassifications([])).toEqual([]);
});
test('moderation category and classification APIs enforce staff access and forward valid changes', async () => {
  async function request(path: string, method: string, body?: unknown, role: string | null = 'staff') {
    return moderationModule.handle(
      new Request('http://localhost/admin/confessions/c' + path, {
        method,
        headers: {
          ...(role ? { 'x-test-auth': 'ok', 'x-test-role': role } : {}),
          ...(body ? { 'content-type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      })
    );
  }
  expect((await request('/categories', 'PUT', { categoryIds: ['a'] })).status).toBe(200);
  expect(loggerMock.info).toHaveBeenCalledWith('cfs.mod.categories id=%s categories=%s by=%s', 'c', 'a', 'test-user');
  returned = [{ version: 2 }];
  expect((await request('/classification/retry', 'POST')).status).toBe(202);
  expect(loggerMock.info).toHaveBeenCalledWith('cfs.mod.classify_retry id=%s v=%s by=%s', 'c', 2, 'test-user');
  for (const role of [null, 'user']) {
    expect((await request('/categories', 'PUT', { categoryIds: [] }, role)).status).toBe(role ? 403 : 401);
    expect((await request('/classification/retry', 'POST', undefined, role)).status).toBe(role ? 403 : 401);
  }
});
