import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { migrateDatabase } from './migrate';
const original = process.env.DATABASE_URL;
if (!original || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(original).hostname))
  throw new Error('Requires local PostgreSQL');
const control = new Pool({ connectionString: original, max: 1 });
const name = `bas_faqs_${crypto.randomUUID().replaceAll('-', '')}`;
let db: { $client: { end: () => Promise<void>; query: (sql: string) => Promise<unknown> } } | undefined;
let checks = 0;
function check(value: unknown, message: string) {
  assert.ok(value, message);
  checks++;
}
try {
  await control.query(`CREATE DATABASE "${name}"`);
  const url = new URL(original);
  url.pathname = `/${name}`;
  await migrateDatabase(url.href);
  await migrateDatabase(url.href);
  process.env.DATABASE_URL = url.href;
  process.env.NODE_ENV = 'test';
  process.env.BETTER_AUTH_URL = 'http://localhost:3347';
  process.env.BETTER_AUTH_SECRET = 'faq-disposable-integration-fixture-secret-123456';
  const logger = (await import('../src/configs/logger.config')).default;
  for (const transport of [...logger.transports])
    if (transport.constructor.name !== 'Console') logger.remove(transport);
  db = (await import('../src/lib/db/orm')).default;
  const { createStaff } = await import('../src/modules/staff/staff.service');
  const { auth } = await import('../src/lib/auth');
  const { faqModule } = await import('../src/modules/faqs/faq.module');
  const { Elysia } = await import('elysia');
  const admin = (
    await createStaff({
      name: 'FAQ Admin',
      email: 'faq-admin@example.test',
      password: 'Fixture-password-123',
      roleIds: ['role-admin'],
      isSuperAdmin: true
    })
  ).user;
  await db!.$client.query('update staff_profiles set onboarding_completed=true');
  const staff = (
    await createStaff(
      { name: 'FAQ Staff', email: 'faq-staff@example.test', password: 'Fixture-password-123' },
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
        .filter((value) => !value.includes('Max-Age=0'))
        .map((value) => value.split(';')[0])
        .join('; ');
    }
    const cookie = await login(admin.email),
      staffCookie = await login(staff.email);
    const app = new Elysia().group('/api', (api) => api.use(faqModule));
    const call = (path: string, method = 'GET', body?: unknown, session = '') =>
      app.handle(
        new Request(`http://localhost:3347/api${path}`, {
          method,
          headers: { cookie: session, ...(body ? { 'content-type': 'application/json' } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {})
        })
      );
    const initial = await call('/faqs');
    check(initial.status === 200, 'Public endpoint accessible');
    check(initial.headers.get('cache-control') === 'no-store', 'Public cache disabled');
    const seeded = (await initial.json()) as { items: { id: string; question: string; answer: unknown }[] };
    check(seeded.items.length === 5, 'Migration seeds five FAQs exactly once');
    check(seeded.items[0]?.question === 'Có cần đăng nhập không?', 'Original order preserved');
    check(!('revision' in seeded) && !('visible' in seeded.items[0]!), 'Public response excludes metadata');
    const record = (await (await call('/admin/faqs', 'GET', undefined, cookie)).json()) as {
      revision: number;
      items: import('../src/modules/faqs/faq.schema').FaqItem[];
    };
    check(record.revision === 0, 'Initial revision is zero');
    for (const method of ['GET', 'PUT']) {
      check(
        (
          await call(
            '/admin/faqs',
            method,
            method === 'PUT' ? { revision: record.revision, items: record.items } : undefined
          )
        ).status === 401,
        `Anonymous ${method} rejected`
      );
      check(
        (
          await call(
            '/admin/faqs',
            method,
            method === 'PUT' ? { revision: record.revision, items: record.items } : undefined,
            staffCookie
          )
        ).status === 403,
        `Staff ${method} rejected`
      );
    }
    // Keep only writable fields; the response contains audit metadata.
    const write = { revision: record.revision, items: record.items };
    const first = write.items[0]!;
    const invalid = [
      {
        ...write,
        items: [
          {
            ...first,
            answer: {
              type: 'doc',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'text', onclick: 'alert(1)' }] }]
            }
          }
        ]
      },
      { ...write, items: [first, first] },
      { ...write, items: [{ ...first, question: '  ' }] },
      { ...write, items: [{ ...first, answer: { type: 'doc', content: [{ type: 'paragraph' }] } }] },
      {
        ...write,
        items: [
          {
            ...first,
            answer: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: ' \n ' }] }] }
          }
        ]
      },
      { ...write, items: [{ ...first, answer: '<b>raw HTML</b>' }] },
      {
        ...write,
        items: [
          { ...first, answer: { type: 'doc', content: [{ type: 'image', attrs: { src: 'javascript:alert(1)' } }] } }
        ]
      },
      {
        ...write,
        items: [
          {
            ...first,
            answer: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    {
                      type: 'text',
                      text: 'text',
                      marks: [{ type: 'textStyle', attrs: { color: 'red;position:fixed' } }]
                    }
                  ]
                }
              ]
            }
          }
        ]
      },
      {
        ...write,
        items: [
          {
            ...first,
            answer: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: 'text', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }
                  ]
                }
              ]
            }
          }
        ]
      }
    ];
    for (const body of invalid)
      check((await call('/admin/faqs', 'PUT', body, cookie)).status === 422, 'Invalid FAQ rejected');
    const answer = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Xin chào BAS',
              marks: [
                { type: 'bold' },
                { type: 'italic' },
                { type: 'textStyle', attrs: { color: 'var(--faq-color-blue)' } }
              ]
            },
            { type: 'hardBreak' },
            { type: 'text', text: 'Cảm ơn.' }
          ]
        }
      ]
    };
    const items = [
      { ...write.items[1]!, question: '  Câu hỏi đã sửa  ', answer },
      { ...first, visible: false }
    ];
    const saved = await call('/admin/faqs', 'PUT', { revision: 0, items }, cookie);
    check(saved.status === 200, `Admin saves supported rich text: ${await saved.clone().text()}`);
    const result = (await saved.json()) as { revision: number; updatedBy: string; updatedAt: string; items: unknown[] };
    check(
      result.revision === 1 && result.updatedBy === admin.id && Boolean(result.updatedAt),
      'Revision and audit recorded'
    );
    const published = (await (await call('/faqs')).json()) as { items: { question: string; answer: unknown }[] };
    check(
      published.items.length === 1 && published.items[0]?.question === 'Câu hỏi đã sửa',
      'Order, trim, deletion and hidden state applied'
    );
    assert.deepEqual(published.items[0]?.answer, answer);
    checks++;
    check((await call('/admin/faqs', 'PUT', write, cookie)).status === 409, 'Stale revision rejected');
    const writes = await Promise.all([
      call('/admin/faqs', 'PUT', { revision: 1, items: [] }, cookie),
      call('/admin/faqs', 'PUT', { revision: 1, items }, cookie)
    ]);
    assert.deepEqual(writes.map((response) => response.status).sort(), [200, 409]);
    checks++;
    const current = (await (await call('/admin/faqs', 'GET', undefined, cookie)).json()) as { revision: number };
    check(
      (await call('/admin/faqs', 'PUT', { revision: current.revision, items: [] }, cookie)).status === 200,
      'Admin can delete all FAQs'
    );
    assert.deepEqual(await (await call('/faqs')).json(), { items: [] });
    checks++;
    const restarted = new Elysia().group('/api', (api) => api.use(faqModule));
    assert.deepEqual(await (await restarted.handle(new Request('http://localhost/api/faqs'))).json(), { items: [] });
    checks++;
    await sql.query('update staff_profiles set onboarding_completed=false where user_id=$1', [admin.id]);
    for (const method of ['GET', 'PUT'])
      check(
        (await call('/admin/faqs', method, method === 'PUT' ? write : undefined, cookie)).status === 403,
        'Incomplete onboarding rejected'
      );
    await sql.query('update staff_profiles set onboarding_completed=true, is_active=false where user_id=$1', [
      admin.id
    ]);
    check((await call('/admin/faqs', 'GET', undefined, cookie)).status === 401, 'Deactivated admin cookie rejected');
    await sql.query('update staff_profiles set is_active=true where user_id=$1', [admin.id]);
    await sql.query('delete from staff_roles where user_id=$1', [admin.id]);
    check((await call('/admin/faqs', 'GET', undefined, cookie)).status === 200, 'Super Admin flag works without roles');
    await sql.query('update users set is_super_admin=false where id=$1', [admin.id]);
    check((await call('/admin/faqs', 'GET', undefined, cookie)).status === 403, 'Live role revocation enforced');
    console.log(`FAQ integration: ${checks} checks passed (disposable PostgreSQL, real cookie auth).`);
  } finally {
    await sql.end();
  }
} finally {
  await db?.$client.end();
  // Pool.end() may resolve while PostgreSQL is still processing socket closure.
  for (let attempt = 0; attempt < 40; attempt++) {
    const active = await control.query('select 1 from pg_stat_activity where datname=$1', [name]);
    if (!active.rowCount) break;
    await Bun.sleep(25);
  }
  await control.query(`DROP DATABASE IF EXISTS "${name}"`);
  await control.end();
}
