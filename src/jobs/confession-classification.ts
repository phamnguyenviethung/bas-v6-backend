import { Queue, Worker, UnrecoverableError, type Job } from 'bullmq';
import Redis, { type RedisOptions } from 'ioredis';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import db from '@/lib/db/orm';
import {
  confessionCategories as categories,
  confessionClassificationTasks as tasks,
  confessions
} from '@/lib/db/schema';
import { classificationConfig } from '@/configs/classification.config';
import logger from '@/configs/logger.config';
import {
  applyClassification,
  setClassificationEnqueuer,
  type ClassificationJob
} from '@/modules/confession-categories/classification.service';
import { classifyContent, classificationErrorMessage, isRetryableClassificationError } from './confession-classifier';

export const CLASSIFICATION_QUEUE = 'confession-classification';
export const classificationJobId = (job: ClassificationJob) => `classify-${job.confessionId}-${job.version}`;

export function sanitizeRedisUrl(raw: string): string {
  const protoMatch = raw.match(/^(rediss?:\/\/)/);
  if (!protoMatch || !protoMatch[1]) return raw;
  const proto = protoMatch[1];
  const rest = raw.slice(proto.length);
  const lastAt = rest.lastIndexOf('@');
  if (lastAt === -1) return raw;
  const authPart = rest.slice(0, lastAt);
  const hostPart = rest.slice(lastAt + 1);

  const colonIdx = authPart.indexOf(':');
  let user = '';
  let pass = '';
  if (colonIdx === -1) {
    pass = authPart;
  } else {
    user = authPart.slice(0, colonIdx);
    pass = authPart.slice(colonIdx + 1);
  }

  let decodedUser = user;
  try {
    decodedUser = decodeURIComponent(user);
  } catch {}
  let decodedPass = pass;
  try {
    decodedPass = decodeURIComponent(pass);
  } catch {}

  const encodedUser = encodeURIComponent(decodedUser);
  const encodedPass = encodeURIComponent(decodedPass);
  const authStr = colonIdx === -1 ? encodedPass : `${encodedUser}:${encodedPass}`;
  return `${proto}${authStr}@${hostPart}`;
}

export function startClassificationRuntime({ classify = classifyContent }: { classify?: typeof classifyContent } = {}) {
  const config = classificationConfig();
  if (!config.redisUrl) {
    logger.warn('REDIS_URL is missing; confession classification remains in the database outbox');
    return { close: async () => {} };
  }
  const redisUrl = sanitizeRedisUrl(config.redisUrl);
  const isTls = redisUrl.startsWith('rediss://');
  const baseOptions: RedisOptions = {
    lazyConnect: true,
    connectTimeout: 10000,
    commandTimeout: 10000,
    family: 4,
    ...(isTls ? { tls: { rejectUnauthorized: false } } : {})
  };
  const producer = new Redis(redisUrl, {
    ...baseOptions,
    maxRetriesPerRequest: 1
  });
  const consumer = new Redis(redisUrl, {
    ...baseOptions,
    maxRetriesPerRequest: null
  });
  let redisUnavailable = false;
  const redisError = (err?: unknown) => {
    const message = err instanceof Error ? err.message : typeof err === 'string' ? err : undefined;
    if (!redisUnavailable) {
      if (message) {
        logger.warn('Classification Redis unavailable (%s); submissions are retained in the database outbox', message);
      } else {
        logger.warn('Classification Redis unavailable; submissions are retained in the database outbox');
      }
    }
    redisUnavailable = true;
  };
  producer.on('error', redisError);
  consumer.on('error', redisError);
  producer.on('ready', () => {
    redisUnavailable = false;
  });
  consumer.on('ready', () => {
    redisUnavailable = false;
  });
  const queue = new Queue<ClassificationJob>(CLASSIFICATION_QUEUE, {
    connection: producer,
    prefix: config.prefix,
    defaultJobOptions: {
      attempts: config.attempts,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { age: 86400, count: 1000 },
      removeOnFail: { age: 604800, count: 1000 }
    }
  });
  queue.on('error', redisError);
  let closing = false;
  let dispatching = false;
  const whereJob = (job: ClassificationJob) =>
    and(
      eq(tasks.confessionId, job.confessionId),
      eq(tasks.version, job.version),
      inArray(tasks.status, ['pending', 'processing'])
    );
  async function enqueue(job: ClassificationJob) {
    if (closing) return;
    // No await for readiness: producers fail quickly during a Redis outage.
    const existing = await queue.getJob(classificationJobId(job));
    if (existing) {
      const state = await existing.getState();
      if (state === 'failed') {
        await db
          .update(tasks)
          .set({ status: 'failed', error: 'Classification job failed; retry or assign categories manually' })
          .where(whereJob(job));
        return;
      }
      if (state !== 'completed') return;
      await existing.remove();
    }
    await queue.add('classify', job, { jobId: classificationJobId(job) });
    await db.update(tasks).set({ dispatchedAt: new Date() }).where(whereJob(job));
    logger.info('cfs.classify.queued id=%s v=%s', job.confessionId, job.version);
  }
  async function dispatch() {
    if (dispatching || closing) return;
    dispatching = true;
    try {
      // Oldest dispatch first prevents a large waiting queue from starving new submissions.
      const pending = await db
        .select()
        .from(tasks)
        .where(inArray(tasks.status, ['pending', 'processing']))
        .orderBy(sql`${tasks.dispatchedAt} asc nulls first`, asc(tasks.confessionId))
        .limit(100);
      for (const task of pending) {
        await enqueue({ confessionId: task.confessionId, version: task.version });
        // Also rotate existing waiting/active jobs through reconciliation batches.
        await db.update(tasks).set({ dispatchedAt: new Date() }).where(whereJob(task));
      }
    } catch (err) {
      redisError(err);
    } finally {
      dispatching = false;
    }
  }
  const worker = new Worker<ClassificationJob>(
    CLASSIFICATION_QUEUE,
    async (job: Job<ClassificationJob>) => {
      const [task] = await db
        .update(tasks)
        .set({ status: 'processing', attempts: sql`${tasks.attempts} + 1`, model: config.model, error: null })
        .where(whereJob(job.data))
        .returning();
      if (!task) return;
      try {
        if (task.attempts > config.attempts) throw new UnrecoverableError('Classification attempt limit reached');
        const [confession] = await db
          .select({ content: confessions.content })
          .from(confessions)
          .where(eq(confessions.id, job.data.confessionId));
        if (!confession) {
          logger.info(
            'cfs.classify.skipped id=%s v=%s reason=missing_confession',
            job.data.confessionId,
            job.data.version
          );
          return;
        }
        const active = await db
          .select()
          .from(categories)
          .where(eq(categories.isActive, true))
          .orderBy(asc(categories.id));
        logger.info(
          'cfs.classify.start id=%s v=%s attempt=%s model=%s categories=%s',
          job.data.confessionId,
          job.data.version,
          task.attempts,
          config.model,
          active.length
        );
        const result = active.length
          ? await classify(confession.content, active, config, undefined, job.data)
          : { probabilities: {}, model: config.model };
        await applyClassification(job.data, result.probabilities, config.threshold, result.model);
      } catch (error) {
        const retryable = !(error instanceof UnrecoverableError) && isRetryableClassificationError(error);
        const final = !retryable || task.attempts >= config.attempts || job.attemptsMade + 1 >= config.attempts;
        const message = classificationErrorMessage(error);
        await db
          .update(tasks)
          .set({ status: final ? 'failed' : 'pending', error: message })
          .where(whereJob(job.data));
        logger.warn(
          'cfs.classify.failed id=%s v=%s attempt=%s terminal=%s error=%s',
          job.data.confessionId,
          job.data.version,
          task.attempts,
          final,
          message
        );
        if (!retryable) throw new UnrecoverableError('Classification cannot be retried automatically');
        throw new Error('Classification attempt failed');
      }
    },
    { connection: consumer, prefix: config.prefix, concurrency: config.concurrency }
  );
  worker.on('error', redisError);
  worker.on('failed', (job) => {
    if (job)
      void (async () => {
        if ((await job.getState()) === 'failed')
          await db
            .update(tasks)
            .set({ status: 'failed', error: 'Classification job failed; retry or assign categories manually' })
            .where(whereJob(job.data));
      })().catch(() => logger.warn('Failed to record classification job failure'));
  });
  setClassificationEnqueuer(enqueue);
  const timer = setInterval(() => {
    void dispatch();
  }, 5000);
  timer.unref();
  void dispatch();
  return {
    async close() {
      closing = true;
      clearInterval(timer);
      setClassificationEnqueuer(undefined);
      // Give in-flight requests time to finish, then disconnect blocking Redis commands.
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const workerClosing = worker.close();
      await Promise.race([
        workerClosing,
        new Promise<void>((resolve) => {
          timeout = setTimeout(
            () => {
              void worker.disconnect().catch(() => {});
              consumer.disconnect();
              resolve();
            },
            config.timeoutMs * (config.fallbackModel && config.fallbackModel !== config.model ? 2 : 1) + 5000
          );
        })
      ]);
      clearTimeout(timeout);
      producer.disconnect();
      consumer.disconnect();
      await queue.close();
    }
  };
}
