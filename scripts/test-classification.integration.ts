/** Real PostgreSQL + disposable Redis; AI is injected, never billed. */
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { migrateDatabase } from './migrate';
const original = process.env.DATABASE_URL;
if (!original || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(original).hostname))
  throw new Error('A local DATABASE_URL is required');
const name = `bas_classification_${crypto.randomUUID().replaceAll('-', '')}`;
const redisName = name.replaceAll('_', '-');
const control = new Pool({ connectionString: original, max: 1 });
let db: typeof import('../src/lib/db/orm').default | undefined;
let runtime: { close(): Promise<void> } | undefined;
let secondRuntime: { close(): Promise<void> } | undefined;
let redis: Redis | undefined;
let queue: Queue | undefined;
let checks = 0;
const check = (value: unknown, message: string) => {
  assert.ok(value, message);
  checks++;
};
async function docker(...args: string[]) {
  const proc = Bun.spawn(['docker', ...args], { stdout: 'pipe', stderr: 'pipe' });
  const [output, error, status] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited
  ]);
  if (status) throw new Error(`Docker ${args[0]} failed: ${error}`);
  return output.trim();
}
async function until(predicate: () => Promise<boolean>, label: string, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}`);
    await Bun.sleep(50);
  }
}
try {
  await control.query(`CREATE DATABASE "${name}"`);
  const database = new URL(original);
  database.pathname = `/${name}`;
  process.env.DATABASE_URL = database.toString();
  process.env.NODE_ENV = 'test';
  process.env.CFS_CLASSIFICATION_TIMEOUT_MS = '500';
  process.env.CFS_CLASSIFICATION_ATTEMPTS = '3';
  await migrateDatabase(database.toString());
  await migrateDatabase(database.toString());
  await docker(
    'run',
    '--rm',
    '-d',
    '--name',
    redisName,
    '-p',
    '127.0.0.1::6379',
    'redis:latest',
    'redis-server',
    '--appendonly',
    'yes',
    '--maxmemory-policy',
    'noeviction'
  );
  const address = await docker('port', redisName, '6379/tcp');
  process.env.REDIS_URL = `redis://${address}`;
  redis = new Redis(process.env.REDIS_URL);
  redis.on('error', () => {}); // Redis may still be accepting connections immediately after container start.
  await redis.ping();
  const logger = (await import('../src/configs/logger.config')).default;
  for (const transport of [...logger.transports])
    if (transport.constructor.name !== 'Console') logger.remove(transport);
  db = (await import('../src/lib/db/orm')).default;
  const service = await import('../src/modules/confession-categories/category.service');
  const classification = await import('../src/modules/confession-categories/classification.service');
  const { createConfession, listConfessionsByVisitor } = await import('../src/modules/confession/confession.service');
  const { startClassificationRuntime, CLASSIFICATION_QUEUE, classificationJobId } =
    await import('../src/jobs/confession-classification');
  const { classificationConfig } = await import('../src/configs/classification.config');
  const { confessionCategories, confessionCategoryLinks, confessionClassificationTasks, confessions } =
    await import('../src/lib/db/schema');
  const { eq } = await import('drizzle-orm');
  const fingerprint = { visitorId: `v-${name}`, ipHash: 'integration-hash', userAgent: 'classification-test' };
  const task = async (id: string) =>
    (
      await db!.select().from(confessionClassificationTasks).where(eq(confessionClassificationTasks.confessionId, id))
    )[0]!;
  const linked = async (id: string) =>
    (await db!.select().from(confessionCategoryLinks).where(eq(confessionCategoryLinks.confessionId, id))).map(
      (row) => row.categoryId
    );
  const makeConfession = async () => {
    const id = crypto.randomUUID();
    await db!.insert(confessions).values({ id, content: 'Nội dung thử nghiệm '.repeat(10), status: 'pending' });
    return id;
  };
  const a = (await service.saveCategory(undefined, { name: ' Tình cảm ', description: 'Chuyện tình cảm' })).category;
  const b = (await service.saveCategory(undefined, { name: 'Học tập' })).category;
  const inactive = (await service.saveCategory(undefined, { name: 'Không hoạt động', isActive: false })).category;
  await assert.rejects(service.saveCategory(undefined, { name: 'tÌNH CẢM' }), { status: 409 });
  checks++;
  check((await service.listCategories({ isActive: true })).categories.length === 2, 'Only active categories selected');
  check((await service.listCategories({ search: 'tình' })).categories[0]?.id === a.id, 'Search categories');
  const created = await createConfession({
    content: 'Nội dung gửi confession thử nghiệm '.repeat(10),
    media: [],
    fingerprint
  });
  check(
    (await task(created.id)).status === 'pending',
    'Submission atomically persists its outbox without Redis runtime'
  );
  check(
    (await listConfessionsByVisitor({ visitorId: fingerprint.visitorId })).items[0]?.categories.length === 0,
    'Public category projection'
  );
  let calls = 0;
  let failWith: number | undefined;
  let release: (() => void) | undefined;
  let block = false;
  let entered = false;
  const classify: typeof import('../src/jobs/confession-classifier').classifyContent = async (_content, active) => {
    calls++;
    check(
      active.every((category) => category.id !== inactive.id),
      'AI never receives inactive data'
    );
    if (failWith) throw Object.assign(new Error('private provider details'), { statusCode: failWith });
    if (block) {
      entered = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return {
      model: 'typesafe/jev-1.14',
      probabilities: Object.fromEntries(active.map((category) => [category.id, category.id === a.id ? 0.7 : 0.9]))
    };
  };
  runtime = startClassificationRuntime({ classify });
  await until(async () => (await task(created.id)).status === 'completed', 'initial job');
  check(
    (await linked(created.id)).join() === b.id,
    'Single-label assignment picks highest active category above threshold'
  );
  check((await task(created.id)).model === 'typesafe/jev-1.14', 'Actual fallback model recorded');
  check(
    (await db.select().from(confessions).where(eq(confessions.id, created.id)))[0]?.status === 'pending',
    'Classification does not publish confession'
  );
  await assert.rejects(service.deleteCategory(a.id), { status: 409 });
  checks++;
  await service.saveCategory(a.id, { isActive: false });
  check((await linked(created.id)).includes(a.id), 'Deactivation preserves links');
  await classification.replaceCategories(created.id, [a.id]);
  check((await task(created.id)).status === 'manual', 'Inactive existing category can be retained manually');
  await assert.rejects(classification.replaceCategories(created.id, [inactive.id]), { status: 422 });
  checks++;
  await classification.replaceCategories(created.id, []);
  check((await linked(created.id)).length === 0, 'Manual empty selection clears all categories');
  await assert.rejects(classification.replaceCategories(created.id, [b.id, b.id]), { status: 422 });
  checks++;
  await assert.rejects(classification.retryClassification('missing'), { status: 404 });
  checks++;
  await service.saveCategory(a.id, { isActive: true });
  block = true;
  entered = false;
  await classification.retryClassification(created.id);
  await until(async () => entered, 'blocked AI call');
  const version = (await task(created.id)).version;
  await classification.retryClassification(created.id);
  check((await task(created.id)).version === version, 'Retry request does not duplicate in-flight generation');
  await classification.replaceCategories(created.id, [b.id]);
  release!();
  block = false;
  await Bun.sleep(150);
  check(
    (await task(created.id)).status === 'manual' && (await linked(created.id)).join() === b.id,
    'Manual edit fences late AI completion'
  );
  // A category disabled during inference is rechecked at commit.
  block = true;
  entered = false;
  await classification.retryClassification(created.id);
  await until(async () => entered, 'deactivation race');
  await service.saveCategory(a.id, { isActive: false });
  release!();
  block = false;
  await until(async () => (await task(created.id)).status === 'completed', 'deactivation race completed');
  check(!(await linked(created.id)).includes(a.id), 'Inactive result cannot be newly applied');
  failWith = 401;
  await classification.retryClassification(created.id);
  await until(async () => (await task(created.id)).status === 'failed', 'auth failure');
  check(
    (await task(created.id)).attempts === 1 && !(await task(created.id)).error?.includes('private'),
    'Permanent failure uses one attempt and sanitizes errors'
  );
  failWith = 503;
  await classification.retryClassification(created.id);
  await until(async () => (await task(created.id)).status === 'failed', 'transient retries');
  check((await task(created.id)).attempts === 3, 'Transient errors use exactly three attempts');
  failWith = undefined;
  await service.saveCategory(b.id, { isActive: false });
  const beforeSkip = calls;
  await classification.retryClassification(created.id);
  await until(async () => (await task(created.id)).status === 'skipped', 'no categories');
  check(calls === beforeSkip, 'No AI request without active categories');
  await service.saveCategory(b.id, { isActive: true });
  await runtime.close();
  runtime = undefined;
  const restartId = await makeConfession();
  await classification.retryClassification(restartId);
  secondRuntime = startClassificationRuntime({ classify });
  runtime = startClassificationRuntime({ classify });
  await until(async () => (await task(restartId)).status === 'completed', 'restart and two API instances');
  check(
    (await linked(restartId)).join() === b.id && (await task(restartId)).attempts === 1,
    'Two runtimes share job deduplication'
  );
  await secondRuntime.close();
  secondRuntime = undefined;
  await runtime.close();
  runtime = undefined;
  // Restore an outbox row after its Redis job is lost.
  queue = new Queue(CLASSIFICATION_QUEUE, { connection: redis, prefix: classificationConfig().prefix });
  const lostId = await makeConfession();
  await classification.retryClassification(lostId);
  await db
    .update(confessionClassificationTasks)
    .set({ status: 'processing', dispatchedAt: new Date() })
    .where(eq(confessionClassificationTasks.confessionId, lostId));
  runtime = startClassificationRuntime({ classify });
  await until(async () => (await task(lostId)).status === 'completed', 'missing Redis job reconciliation');
  check((await linked(lostId)).length === 1, 'Lost queue job recovered from DB');
  // Duplicate delivery is a no-op for terminal DB tasks.
  const job = await queue.getJob(classificationJobId({ confessionId: lostId, version: (await task(lostId)).version }));
  await until(async () => (await job?.getState()) === 'completed', 'job finished');
  await job!.remove();
  const previousCalls = calls;
  await queue.add('classify', { confessionId: lostId, version: (await task(lostId)).version });
  await Bun.sleep(200);
  check(calls === previousCalls, 'Duplicate terminal delivery does not call AI');
  const staging = new Queue(CLASSIFICATION_QUEUE, {
    connection: redis,
    prefix: classificationConfig({ NODE_ENV: 'staging' }).prefix
  });
  await staging.add('classify', { confessionId: 'isolated', version: 1 });
  await Bun.sleep(100);
  check((await staging.getWaitingCount()) === 1, 'NODE_ENV namespaces isolate queues');
  await staging.obliterate({ force: true });
  await staging.close();
  // Actual Redis outage still accepts a new submission and outbox is later recovered.
  await docker('pause', redisName);
  const outage = await createConfession({
    content: 'Confession trong lúc Redis lỗi '.repeat(10),
    media: [],
    fingerprint: { ...fingerprint, visitorId: 'outage-' + name }
  });
  check((await task(outage.id)).status === 'pending', 'Redis outage does not reject submission');
  await docker('unpause', redisName);
  await until(async () => (await task(outage.id)).status === 'completed', 'outage recovery', 25000);
  // Force insertion failure after confession insert to verify full transaction rollback.
  await db.$client.query(
    "CREATE FUNCTION classification_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture failure'; END $$"
  );
  await db.$client.query(
    'CREATE TRIGGER classification_test_fail BEFORE INSERT ON confession_classification_tasks FOR EACH ROW EXECUTE FUNCTION classification_test_fail()'
  );
  const countBefore = (await db.$client.query('SELECT count(*)::int as n FROM confessions')).rows[0].n;
  await assert.rejects(
    createConfession({
      content: 'Rollback '.repeat(30),
      media: [],
      fingerprint: { ...fingerprint, visitorId: 'rollback-' + name }
    }),
    { status: 500 }
  );
  checks++;
  check(
    (await db.$client.query('SELECT count(*)::int as n FROM confessions')).rows[0].n === countBefore,
    'Confession and audit rollback if outbox insert fails'
  );
  await db.$client.query('DROP TRIGGER classification_test_fail ON confession_classification_tasks');
  await db.$client.query('DROP FUNCTION classification_test_fail()');
  const unused = (await service.saveCategory(undefined, { name: 'Unused' })).category;
  await service.deleteCategory(unused.id);
  await assert.rejects(service.deleteCategory(unused.id), { status: 404 });
  checks++;
  console.log(`Classification integration passed: ${checks} checks (real PostgreSQL/Redis, injected AI).`);
} finally {
  await docker('unpause', redisName).catch(() => {});
  await secondRuntime?.close();
  await runtime?.close();
  await queue?.close();
  redis?.disconnect();
  await db?.$client.end();
  await docker('rm', '-f', redisName).catch(() => {});
  await control.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await control.end();
}
