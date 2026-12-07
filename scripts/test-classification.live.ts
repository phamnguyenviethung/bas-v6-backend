/** Opt-in live Decisions smoke test including configured fallback. Uses synthetic text, a disposable PostgreSQL DB and Redis container. */
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { OpenRouter } from '@openrouter/sdk';
import { HTTPClient } from '@openrouter/sdk/lib/http';
import { migrateDatabase } from './migrate';
import { classificationConfig } from '../src/configs/classification.config';

async function main() {
  const original = process.env.DATABASE_URL;
  const configuredRedis = process.env.REDIS_URL;
  const config = classificationConfig();
  if (!config.apiKey || !configuredRedis) throw new Error('OPENROUTER_API_KEY and REDIS_URL are required');
  if (!original || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(original).hostname))
    throw new Error('Live smoke requires a local PostgreSQL server');
  const name = `bas_luna_live_${crypto.randomUUID().replaceAll('-', '')}`;
  const redisName = name.replaceAll('_', '-');
  const control = new Pool({ connectionString: original, max: 1 });
  let applicationDb: typeof import('../src/lib/db/orm').default | undefined;
  let runtime: { close(): Promise<void> } | undefined;
  const observations: {
    status: number;
    provider?: string;
    model?: string;
    cost?: number;
    inputTokens?: number;
    error?: string;
  }[] = [];
  const questionIds: string[][] = [];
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
  try {
    // Validate the actual configured Redis endpoint without touching any of its keys.
    const probe = new Redis(configuredRedis, {
      lazyConnect: true,
      connectTimeout: 3000,
      commandTimeout: 3000,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null
    });
    probe.on('error', () => {});
    try {
      await probe.connect();
      assert.equal(await probe.ping(), 'PONG');
    } finally {
      probe.disconnect();
    }
    await control.query(`CREATE DATABASE "${name}"`);
    const url = new URL(original);
    url.pathname = `/${name}`;
    process.env.DATABASE_URL = url.toString();
    process.env.NODE_ENV = 'test';
    await migrateDatabase(url.toString());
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
    process.env.REDIS_URL = `redis://${await docker('port', redisName, '6379/tcp')}`;
    const logger = (await import('../src/configs/logger.config')).default;
    for (const transport of [...logger.transports])
      if (transport.constructor.name !== 'Console') logger.remove(transport);
    applicationDb = (await import('../src/lib/db/orm')).default;
    const db = applicationDb;
    const {
      confessionClassificationTasks: tasks,
      confessionCategoryLinks: links,
      confessions
    } = await import('../src/lib/db/schema');
    const { eq } = await import('drizzle-orm');
    const { saveCategory } = await import('../src/modules/confession-categories/category.service');
    const { confessionModule } = await import('../src/modules/confession/confession.module');
    const { classifyContent } = await import('../src/jobs/confession-classifier');
    const { startClassificationRuntime } = await import('../src/jobs/confession-classification');
    const study = (
      await saveCategory(undefined, {
        name: 'Học tập',
        description:
          'Bài viết chủ yếu về ôn thi, việc học, bài tập, điểm số và phương pháp học. Không chọn chỉ vì tác giả nhắc tới trường hoặc lớp.'
      })
    ).category;
    const love = (
      await saveCategory(undefined, {
        name: 'Tình cảm',
        description:
          'Tình yêu đôi lứa, thích một người, tỏ tình và các mối quan hệ lãng mạn. Không chọn cho tình bạn thông thường hoặc lời cảm ơn.'
      })
    ).category;
    const sport = (
      await saveCategory(undefined, {
        name: 'Thể thao',
        description: 'Tập luyện thể thao, bóng đá, bóng rổ, các trận đấu và thi đấu thể thao.'
      })
    ).category;
    const inactive = (
      await saveCategory(undefined, {
        name: 'Nấu ăn (inactive)',
        description: 'Nấu ăn, công thức món ăn, bữa cơm gia đình.',
        isActive: false
      })
    ).category;
    const http = new HTTPClient();
    http.addHook('beforeRequest', async (request) => {
      assert.equal(request.url, 'https://openrouter.ai/api/alpha/decisions');
      const body = (await request.clone().json()) as { questions: Record<string, unknown>; model: string };
      const ids = Object.keys(body.questions);
      questionIds.push(ids);
      assert.equal(ids.length, 3);
      assert.ok(!ids.includes(inactive.id));
      assert.ok([config.model, config.fallbackModel].includes(body.model));
    });
    http.addHook('response', async (response) => {
      const body = (await response.clone().json()) as {
        provider?: string;
        model?: string;
        usage?: { cost?: number; input_tokens?: number };
        error?: { message?: string };
      };
      observations.push({
        status: response.status,
        provider: body.provider,
        model: body.model,
        cost: body.usage?.cost,
        inputTokens: body.usage?.input_tokens,
        error: body.error?.message
      });
    });
    const client = new OpenRouter({ apiKey: config.apiKey, httpClient: http, appTitle: 'BAS live smoke test' });
    runtime = startClassificationRuntime({
      classify: (content, active, workerConfig) => classifyContent(content, active, workerConfig, client)
    });
    const examples = [
      {
        name: 'Học tập',
        expected: [study.id],
        content:
          'Mình đang ôn thi học kỳ môn Toán và Vật lý, mỗi tối dành hai tiếng làm đề và ghi lại các dạng bài chưa hiểu. Có bạn nào chia sẻ cách hệ thống kiến thức và phân bổ thời gian ôn tập hiệu quả trước kỳ thi không?'
      },
      {
        name: 'Tình cảm là chủ đề chính (có nhắc nhẹ lịch học)',
        expected: [love.id],
        content:
          'Mình đã thích một bạn cùng lớp suốt hơn một năm nay, ngày nào đi học cũng chỉ mong được nhìn thấy bạn ấy cười và trò chuyện cùng bạn ấy sau giờ tan trường. Dạo này sắp thi nên tụi mình hay nhắn tin hỏi bài nhau, nhưng thật lòng điều làm mình bận tâm nhất vẫn là không biết bạn ấy có tình cảm gì với mình không và mình có nên tỏ tình trước khi năm học kết thúc hay không.'
      },
      {
        name: 'Không khớp category active',
        expected: [],
        content:
          'Cuối tuần mình muốn nấu một bữa cơm gia đình, gồm canh chua cá, thịt kho trứng và rau luộc. Mình mới mua nồi cơm điện nên chưa biết canh lượng nước ra sao để cơm dẻo. Ai có công thức và mẹo nấu ăn ngon thì chia sẻ giúp mình nhé.'
      }
    ];
    const results = [];
    const mismatches: string[] = [];
    for (const example of examples) {
      const started = Date.now();
      const visitorId = crypto.randomUUID();
      const response = await confessionModule.handle(
        new Request('http://localhost/confessions/', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.1' },
          body: JSON.stringify({ content: example.content, visitorId })
        })
      );
      assert.equal(response.status, 201, 'Public submission must succeed');
      const created = (await response.json()) as { id: string };
      const submissionMs = Date.now() - started;
      let task: typeof tasks.$inferSelect | undefined;
      const deadline =
        Date.now() +
        config.timeoutMs * config.attempts * (config.fallbackModel && config.fallbackModel !== config.model ? 2 : 1) +
        20000;
      while (Date.now() < deadline) {
        task = (await db.select().from(tasks).where(eq(tasks.confessionId, created.id)))[0];
        if (task && ['completed', 'failed', 'skipped'].includes(task.status)) break;
        await Bun.sleep(100);
      }
      if (task?.status !== 'completed')
        throw new Error(
          `Live task ${example.name}: ${task?.status ?? 'missing'}; ${task?.error ?? 'timeout'}; provider=${JSON.stringify(observations.at(-1))}`
        );
      const assigned = (await db.select().from(links).where(eq(links.confessionId, created.id))).map(
        (row) => row.categoryId
      );
      if (JSON.stringify(assigned.slice().sort()) !== JSON.stringify(example.expected.slice().sort()))
        mismatches.push(example.name);
      assert.ok(
        !Object.keys(task.probabilities ?? {}).includes(inactive.id),
        'Inactive category must be excluded from the actual AI request'
      );
      assert.equal((await db.select().from(confessions).where(eq(confessions.id, created.id)))[0]?.status, 'pending');
      const mine = await confessionModule.handle(
        new Request(`http://localhost/confessions/mine?visitorId=${visitorId}`)
      );
      assert.equal(mine.status, 200);
      const minePage = (await mine.json()) as { items: { id: string; categories: { name: string }[] }[] };
      const item = minePage.items.find((item) => item.id === created.id)!;
      const names = { [study.id]: study.name, [love.id]: love.name, [sport.id]: sport.name };
      const result = {
        example: example.name,
        status: task.status,
        model: task.model,
        attempts: task.attempts,
        submissionMs,
        totalMs: Date.now() - started,
        categories: item.categories.map((category) => category.name),
        probabilities: Object.fromEntries(
          Object.entries(task.probabilities ?? {}).map(([id, probability]) => [names[id], probability])
        )
      };
      results.push(result);
      console.log(JSON.stringify(result));
    }
    console.log(
      JSON.stringify({
        liveDecisions: true,
        configuredRedisPing: true,
        model: config.model,
        fallbackModel: config.fallbackModel,
        prefix: classificationConfig().prefix,
        casesPassed: results.length - mismatches.length,
        mismatches,
        requests: questionIds.length,
        providerResponses: observations,
        totalCost: observations.reduce((sum, request) => sum + (request.cost ?? 0), 0),
        disposableData: true
      })
    );
    assert.deepEqual(mismatches, [], 'Live semantic classification mismatches');
  } finally {
    await runtime?.close();
    await applicationDb?.$client.end();
    await docker('rm', '-f', redisName).catch(() => {});
    await control.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await control.end();
  }
}
main().catch((error) => {
  const key = process.env.OPENROUTER_API_KEY;
  let message = error instanceof Error ? error.message : 'Live smoke test failed';
  if (key) message = message.replaceAll(key, '[REDACTED]');
  console.error(message.replace(/sk-or-[A-Za-z0-9_-]+/g, '[REDACTED]'));
  process.exitCode = 1;
});
