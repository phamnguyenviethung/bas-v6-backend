import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { migrateDatabase } from './migrate';
const original = process.env.DATABASE_URL;
if (!original || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(original).hostname))
  throw new Error('Requires local PostgreSQL');
const control = new Pool({ connectionString: original, max: 1 });
const name = `bas_appearance_${crypto.randomUUID().replaceAll('-', '')}`;
let db: { $client: { end: () => Promise<void>; query: (sql: string) => Promise<unknown> } } | undefined;
let checks = 0;
const check = (value: unknown, message: string) => {
  assert.ok(value, message);
  checks++;
};
try {
  await control.query(`CREATE DATABASE "${name}"`);
  const url = new URL(original);
  url.pathname = `/${name}`;
  await migrateDatabase(url.href);
  await migrateDatabase(url.href);
  process.env.DATABASE_URL = url.href;
  process.env.NODE_ENV = 'test';
  process.env.BETTER_AUTH_URL = 'http://localhost:3347';
  process.env.BETTER_AUTH_SECRET = 'appearance-disposable-fixture-secret-only-123456';
  const logger = (await import('../src/configs/logger.config')).default;
  for (const transport of [...logger.transports])
    if (transport.constructor.name !== 'Console') logger.remove(transport);
  const orm = (await import('../src/lib/db/orm')).default;
  db = orm;
  const { createStaff } = await import('../src/modules/staff/staff.service');
  const { auth } = await import('../src/lib/auth');
  const { appearanceModule } = await import('../src/modules/appearance/appearance.module');
  const { Elysia } = await import('elysia');
  const admin = (
    await createStaff({
      name: 'Theme Admin',
      email: 'theme-admin@example.test',
      password: 'Fixture-password-123',
      roleIds: ['role-admin'],
      isSuperAdmin: true
    })
  ).user;
  await db!.$client.query('update staff_profiles set onboarding_completed=true');
  const staff = (
    await createStaff(
      { name: 'Theme Staff', email: 'theme-staff@example.test', password: 'Fixture-password-123' },
      admin.id
    )
  ).user;
  const sql = new Pool({ connectionString: url.href, max: 1 });
  try {
    await sql.query('update staff_profiles set onboarding_completed=true');
    async function login(email: string) {
      const result = await auth.api.signInEmail({
        body: { email, password: 'Fixture-password-123' },
        returnHeaders: true
      });
      return result.headers
        .getSetCookie()
        .filter((v) => !v.includes('Max-Age=0'))
        .map((v) => v.split(';')[0])
        .join('; ');
    }
    const cookie = await login(admin.email),
      staffCookie = await login(staff.email);
    const makeApp = () => new Elysia().group('/api', (api) => api.use(appearanceModule));
    const app = makeApp();
    const call = (path: string, method = 'GET', body?: unknown, session = '') =>
      app.handle(
        new Request(`http://localhost:3347/api${path}`, {
          method,
          headers: { cookie: session, ...(body ? { 'content-type': 'application/json' } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {})
        })
      );
    const initial = await call('/site-appearance');
    check(initial.status === 200, 'Public endpoint needs no authentication');
    assert.deepEqual(await initial.json(), { themeId: 'default', decorEnabled: true, effectsEnabled: false });
    checks++;
    check(initial.headers.get('cache-control') === 'no-store', 'Public settings are not cached');
    const xmas = { themeId: 'xmas', decorEnabled: true, effectsEnabled: true };
    for (const method of ['GET', 'PUT']) {
      check(
        (await call('/admin/site-appearance', method, method === 'PUT' ? xmas : undefined)).status === 401,
        `Anonymous ${method} rejected`
      );
      check(
        (await call('/admin/site-appearance', method, method === 'PUT' ? xmas : undefined, staffCookie)).status === 403,
        `Staff ${method} rejected`
      );
    }
    for (const body of [
      { ...xmas, themeId: 'custom' },
      { ...xmas, decorEnabled: false },
      { ...xmas, themeId: 'default' },
      { themeId: 'xmas' }
    ])
      check((await call('/admin/site-appearance', 'PUT', body, cookie)).status === 422, 'Invalid settings rejected');
    const saved = await call('/admin/site-appearance', 'PUT', xmas, cookie);
    check(saved.status === 200, 'Admin applies Xmas');
    const record = (await saved.json()) as { updatedBy: string; updatedAt: string };
    check(
      record.updatedBy === admin.id && Boolean(record.updatedAt),
      'Update records its authenticated actor and time'
    );
    assert.deepEqual(await (await call('/site-appearance')).json(), xmas);
    checks++;
    const restarted = makeApp();
    assert.deepEqual(await (await restarted.handle(new Request('http://localhost/api/site-appearance'))).json(), xmas);
    checks++;
    const reconnected = new Pool({ connectionString: url.href, max: 1 });
    try {
      check(
        (await reconnected.query('select theme_id from site_appearance')).rows[0].theme_id === 'xmas',
        'Settings persist across DB connections'
      );
    } finally {
      await reconnected.end();
    }
    check(
      (
        await call(
          '/admin/site-appearance',
          'PUT',
          { themeId: 'default', decorEnabled: true, effectsEnabled: false },
          cookie
        )
      ).status === 200,
      'Admin can restore default'
    );
    await sql.query('delete from site_appearance');
    check((await call('/site-appearance')).status === 200, 'Missing singleton safely defaults');
    check(
      (await call('/admin/site-appearance', 'PUT', xmas, cookie)).status === 200,
      'Admin save recreates missing singleton'
    );
    console.log(`Appearance integration: ${checks} checks passed (disposable PostgreSQL, real cookie auth).`);
  } finally {
    await sql.end();
  }
} finally {
  await db?.$client.end();
  for (let attempt = 0; attempt < 40; attempt++) {
    const active = await control.query('select 1 from pg_stat_activity where datname=$1', [name]);
    if (!active.rowCount) break;
    await Bun.sleep(25);
  }
  await control.query(`DROP DATABASE IF EXISTS "${name}"`);
  await control.end();
}
