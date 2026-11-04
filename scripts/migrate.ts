import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { fileURLToPath } from 'node:url';

/** Additive baseline supports existing db:push databases and empty installations. */
export async function migrateDatabase(connectionString: string) {
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    await client.query('select pg_advisory_lock(180426, 2)');
    const existing = await client.query("select to_regclass('public.accounts') as accounts");
    if (existing.rows[0]?.accounts) {
      const duplicates = await client.query(
        'select 1 from accounts group by provider_id, account_id having count(*) > 1 limit 1'
      );
      if (duplicates.rowCount)
        throw new Error('Duplicate account provider/account keys: resolve them before migration.');
    }
    await migrate(drizzle(client), { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  } finally {
    await client.query('select pg_advisory_unlock(180426, 2)').catch(() => {});
    client.release();
    await pool.end();
  }
}
if (import.meta.main) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  await migrateDatabase(process.env.DATABASE_URL);
  console.log('Database migrations complete.');
}
