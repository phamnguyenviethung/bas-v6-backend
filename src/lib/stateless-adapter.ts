import type { BetterAuthOptions } from 'better-auth';
import type { DBAdapter, DBTransactionAdapter } from '@better-auth/core/db/adapter';

/** Keep Better Auth's encrypted cookie as the only session record. Never retain tokens here. */
function wrap<T extends DBAdapter | DBTransactionAdapter>(adapter: T): T {
  const ephemeral = (model: string) => model === 'session';
  const result = {
    ...adapter,
    create: async (input: Parameters<DBAdapter['create']>[0]) =>
      ephemeral(input.model) ? { ...input.data, id: input.data.id ?? crypto.randomUUID() } : adapter.create(input),
    findOne: async (input: Parameters<DBAdapter['findOne']>[0]) =>
      ephemeral(input.model) ? null : adapter.findOne(input),
    findMany: async (input: Parameters<DBAdapter['findMany']>[0]) =>
      ephemeral(input.model) ? [] : adapter.findMany(input),
    count: async (input: Parameters<DBAdapter['count']>[0]) => (ephemeral(input.model) ? 0 : adapter.count(input)),
    consumeOne: async (input: Parameters<DBAdapter['consumeOne']>[0]) =>
      ephemeral(input.model) ? null : adapter.consumeOne(input),
    incrementOne: async (input: Parameters<DBAdapter['incrementOne']>[0]) =>
      ephemeral(input.model) ? null : adapter.incrementOne(input),
    update: async (input: Parameters<DBAdapter['update']>[0]) =>
      ephemeral(input.model) ? null : adapter.update(input),
    updateMany: async (input: Parameters<DBAdapter['updateMany']>[0]) =>
      ephemeral(input.model) ? 0 : adapter.updateMany(input),
    delete: async (input: Parameters<DBAdapter['delete']>[0]) =>
      ephemeral(input.model) ? undefined : adapter.delete(input),
    deleteMany: async (input: Parameters<DBAdapter['deleteMany']>[0]) =>
      ephemeral(input.model) ? 0 : adapter.deleteMany(input)
  };
  if ('transaction' in adapter)
    Object.assign(result, {
      transaction: <R>(callback: (tx: DBTransactionAdapter) => Promise<R>) =>
        adapter.transaction((tx) => callback(wrap(tx)))
    });
  return result as T;
}
export const withoutSessionStorage =
  (factory: (options: BetterAuthOptions) => DBAdapter) =>
  (options: BetterAuthOptions): DBAdapter =>
    wrap(factory(options));
