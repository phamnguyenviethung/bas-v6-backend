import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { PgDialect } from 'drizzle-orm/pg-core';
import { migrateDatabase } from './migrate';
const original = process.env.DATABASE_URL;
if (!original || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(original).hostname))
  throw new Error('A local DATABASE_URL is required');
const control = new Pool({ connectionString: original, max: 1 });
const name = `bas_analytics_${crypto.randomUUID().replaceAll('-', '')}`;
const url = new URL(original);
url.pathname = `/${name}`;
let database: { $client: { end: () => Promise<void> } } | undefined;
let server: ReturnType<typeof Bun.serve> | undefined;
let checks = 0;
function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks++;
}
await control.query(`CREATE DATABASE "${name}"`);
try {
  await migrateDatabase(url.toString());
  process.env.DATABASE_URL = url.toString();
  process.env.NODE_ENV = 'test';
  process.env.BETTER_AUTH_SECRET = 'analytics-disposable-only-secret-at-least-32-chars';
  process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3347';
  process.env.DASHBOARD_URL = 'http://127.0.0.1:5237';
  const logger = (await import('../src/configs/logger.config')).default;
  for (const transport of [...logger.transports])
    if (transport.constructor.name !== 'Console') logger.remove(transport);
  const db = (await import('../src/lib/db/orm')).default;
  database = db;
  const { moderationAnalyticsQuery } = await import('../src/modules/confession/analytics.service');
  const { createStaff } = await import('../src/modules/staff/staff.service');
  const { completeOnboarding } = await import('../src/modules/staff/onboarding.service');
  const { avatarStyleIds } = await import('../src/modules/staff/avatar-styles');
  const { moderationModule } = await import('../src/modules/confession/moderation.module');
  const { staffModule } = await import('../src/modules/staff/staff.module');
  const { rolesModule } = await import('../src/modules/roles/roles.module');
  const { auth } = await import('../src/lib/auth');
  const { Elysia } = await import('elysia');
  const { cors } = await import('@elysiajs/cors');
  const app = new Elysia()
    .use(cors({ origin: ['http://127.0.0.1:5237'], credentials: true }))
    .mount(auth.handler)
    .group('/api', (api) => api.use(staffModule).use(rolesModule).use(moderationModule));
  const admin = (
    await createStaff({
      name: 'Nguyễn Minh Anh',
      email: 'analytics-admin@example.test',
      password: 'Analytics-test-123',
      isSuperAdmin: true,
      roleIds: ['role-admin']
    })
  ).user;
  const onboarding = {
    name: admin.name,
    nickname: 'Minh Anh',
    description: null,
    dob: null,
    sex: null,
    dobUndisclosed: true,
    sexUndisclosed: true,
    avatar: { kind: 'dicebear' as const, style: 'lorelei' as const, seed: 'analytics-admin' }
  };
  await completeOnboarding(admin.id, onboarding);
  const colleague = (
    await createStaff(
      { name: 'Trần Gia Hân', email: 'analytics-staff@example.test', password: 'Analytics-test-123' },
      admin.id
    )
  ).user;
  const incomplete = (
    await createStaff({ name: 'Lê An', email: 'analytics-new@example.test', password: 'Analytics-test-123' }, admin.id)
  ).user;
  await completeOnboarding(colleague.id, { ...onboarding, name: colleague.name, nickname: 'Gia Hân' });
  const login = async (email: string) => {
    const result = await auth.api.signInEmail({ body: { email, password: 'Analytics-test-123' }, returnHeaders: true });
    return result.headers
      .getSetCookie()
      .filter((value) => !value.includes('Max-Age=0'))
      .map((value) => value.split(';')[0])
      .join('; ');
  };
  const cookie = await login(admin.email);
  const request = (path: string, cookieValue = cookie) =>
    app.handle(
      new Request('http://localhost/api/admin/confessions' + path, {
        headers: cookieValue ? { cookie: cookieValue } : {}
      })
    );
  const now = new Date('2026-11-04T05:00:00.000Z');
  const query = async (id = admin.id, days: 1 | 7 | 15 | 30 | 90 = 7) => {
    const sql = new PgDialect().sqlToQuery(moderationAnalyticsQuery(id, days, now));
    return (await db.$client.query(sql.sql, sql.params)).rows[0].analytics;
  };
  let data = await query();
  check(
    data.snapshot.total === 0 &&
      data.daily.length === 7 &&
      data.personal.processed === 0 &&
      data.hourlySubmissions.length === 24 &&
      data.totals.withMedia === 0 &&
      data.categories.items.length === 0,
    'Empty database returns zeroes, seven days, and 24 hourly buckets'
  );
  check(data.period.startDate === '2026-10-29' && data.period.endDate === '2026-11-04', 'Local date range');
  check((await query(admin.id, 90)).daily.length === 90, 'Ninety-day range is dense');
  check((await query(admin.id, 30)).daily.length === 30, 'Thirty-day range is dense');
  check((await query(admin.id, 15)).daily.length === 15, 'Fifteen-day range is dense');
  check((await query(admin.id, 1)).daily.length === 25, 'Rolling 24-hour range includes partial edge hours');
  const add = async (id: string, created: string, status = 'pending', mediaCount = 0) =>
    db.$client.query(
      'insert into confessions(id,content,status,media_count,created_at,updated_at) values($1,$2,$3,$4,$5,$5)',
      [id, 'Một confession dùng để kiểm tra dữ liệu. '.repeat(5), status, mediaCount, created]
    );
  const decision = async (
    id: string,
    post: string,
    at: string,
    to = 'published',
    by: string | null = admin.id,
    from: string | null = 'pending'
  ) =>
    db.$client.query(
      'insert into confession_status_history(id,confession_id,from_status,to_status,changed_by,created_at) values($1,$2,$3,$4,$5,$6)',
      [id, post, from, to, by, at]
    );
  await add('boundary-before', '2026-11-03T16:59:59Z', 'published');
  await add('boundary-after', '2026-11-03T17:00:00Z', 'published');
  await add('creation-only', '2026-11-04T00:00:00Z', 'published');
  await decision('creation', 'creation-only', '2026-11-04T00:00:00Z', 'published', null, null);
  await decision('first', 'boundary-before', '2026-11-03T16:59:59Z');
  await decision('second', 'boundary-after', '2026-11-03T17:00:00Z', 'rejected', colleague.id);
  await decision('repeat', 'boundary-before', '2026-11-04T01:00:00Z', 'hidden', colleague.id);
  await add('old-decision', '2026-10-01T00:00:00Z', 'published');
  await decision('old', 'old-decision', '2026-10-02T00:00:00Z');
  await decision('old-repeat', 'old-decision', '2026-11-04T01:00:00Z');
  await add('no-history', '2026-11-04T01:00:00Z', 'published', 2);
  await add('fresh', '2026-11-04T04:00:00Z', 'pending', 1);
  await add('six-hours', '2026-11-03T23:00:00Z');
  await add('24-hours', '2026-11-03T05:00:00Z');
  await add('over24', '2026-11-03T04:59:59Z');
  await add('three-days', '2026-11-01T05:00:00Z');
  await add('over3days', '2026-11-01T04:59:59Z');
  await add('future', '2026-11-05T00:00:00Z');
  await db.$client.query(
    'insert into confession_categories(id,name,is_active) values($1,$2,$3),($4,$5,$6),($7,$8,$9),($10,$11,$12)',
    [
      'cat-study',
      'Học tập',
      true,
      'cat-love',
      'Tình cảm',
      true,
      'cat-old',
      'Chuyện cũ',
      false,
      'cat-dead',
      'Ngừng chưa dùng',
      false
    ]
  );
  await db.$client.query(
    'insert into confession_category_links(confession_id,category_id) values($1,$2),($3,$4),($5,$6),($7,$8)',
    ['fresh', 'cat-study', 'boundary-after', 'cat-study', 'old-decision', 'cat-old', 'future', 'cat-love']
  );
  data = await query();
  check(
    data.snapshot.total === 11 && data.snapshot.pending === 6,
    'Snapshot includes all current posts and excludes future rows'
  );
  check(data.totals.withMedia === 2, 'Period withMedia counts posts with attached media');
  check(
    data.hourlySubmissions.length === 24 &&
      data.hourlySubmissions.reduce((sum: number, item: { count: number }) => sum + item.count, 0) ===
        data.totals.submitted &&
      data.hourlySubmissions.find((item: { hour: number }) => item.hour === 0)?.count === 1 &&
      data.hourlySubmissions.find((item: { hour: number }) => item.hour === 11)?.count === 3 &&
      data.hourlySubmissions.find((item: { hour: number }) => item.hour === 23)?.count === 1,
    'Hourly submissions map UTC to 24 Vietnam-local buckets and reconcile totals'
  );
  check(
    data.categories.items.map((item: { id: string }) => item.id).join(',') === 'cat-study,cat-old,cat-love' &&
      !data.categories.items.some((item: { id: string }) => item.id === 'cat-dead'),
    'Categories include unused active rows, used inactive rows, and exclude unused inactive rows'
  );
  const studyCat = data.categories.items.find((item: { id: string }) => item.id === 'cat-study');
  const oldCat = data.categories.items.find((item: { id: string }) => item.id === 'cat-old');
  check(
    studyCat.periodCount === 2 && studyCat.totalCount === 2 && oldCat.periodCount === 0 && oldCat.totalCount === 1,
    'Category periodCount and totalCount respect period boundaries and exclude future links'
  );
  check(
    data.categories.periodUncategorized === 8 && data.categories.totalUncategorized === 8,
    'Uncategorized counts match period and snapshot minus categorized posts'
  );
  check(data.snapshot.overdue === 3, 'Overdue means strictly over 24 hours');
  check(
    data.pendingAge.map((item: { count: number }) => item.count).join(',') === '1,2,2,1',
    'Age bucket boundaries are disjoint and exhaustive'
  );
  check(
    data.totals.processed === 2 && data.personal.processed === 1,
    'Only first pending resolutions count, with correct personal attribution'
  );
  check(
    data.personal.published === 1 && data.personal.hidden === 0,
    'Repeat decisions do not change the first outcome'
  );
  check(
    data.daily.at(-1).processed === 1 && data.daily.at(-2).processed === 1,
    'Vietnam midnight divides daily decisions'
  );
  check(data.daily.at(-1).submitted === 5, 'Submission day uses Vietnam timezone');
  const hourly = await query(admin.id, 1);
  check(
    hourly.totals.submitted === 7 && hourly.totals.processed === 2,
    '24 hours uses a rolling boundary and excludes older submissions'
  );
  check(
    hourly.daily[0].date === '2026-11-03T12:00:00+07:00' && hourly.daily.at(-1).date === '2026-11-04T12:00:00+07:00',
    'Hourly buckets preserve Vietnam timezone'
  );
  check(
    hourly.daily.reduce((sum: number, row: { submitted: number }) => sum + row.submitted, 0) ===
      hourly.totals.submitted,
    'Hourly totals reconcile'
  );
  const partialQuery = new PgDialect().sqlToQuery(
    moderationAnalyticsQuery(admin.id, 1, new Date('2026-11-04T05:30:00Z'))
  );
  const partial = (await db.$client.query(partialQuery.sql, partialQuery.params)).rows[0].analytics;
  check(partial.totals.submitted === 6, 'Partial first hour excludes records before the rolling start');
  check(
    (await request('/analytics?days=1')).status === 200 &&
      (await request('/analytics?days=15')).status === 200 &&
      (await request('/analytics?days=90')).status === 200,
    'New periods including 90 days are accepted by the endpoint'
  );
  const other = await query(colleague.id);
  check(
    other.personal.processed === 1 && other.personal.rejected === 1,
    'Second staff gets only their first decisions'
  );
  check((await request('/analytics?days=7')).status === 200, 'Authenticated completed admin gets analytics');
  check((await request('/analytics?days=30', await login(colleague.email))).status === 200, 'Staff can read analytics');
  check((await request('/analytics?days=3')).status === 422, 'Unsupported periods rejected');
  check((await request('/analytics', '')).status === 401, 'Anonymous analytics denied');
  check((await request('/analytics', await login(incomplete.email))).status === 403, 'Incomplete onboarding denied');
  const localMidnight = new Date('2026-11-03T17:00:00Z');
  const midnightQuery = new PgDialect().sqlToQuery(moderationAnalyticsQuery(admin.id, 7, localMidnight));
  const midnight = (await db.$client.query(midnightQuery.sql, midnightQuery.params)).rows[0].analytics;
  check(
    midnight.period.endDate === '2026-11-04' && midnight.daily.at(-1).submitted === 1,
    'Exact local midnight includes the first submission of the new day'
  );
  const recentAt = new Date(Date.now() - 60_000).toISOString();
  await add('live-http-admin', recentAt, 'published');
  await decision('live-h-admin', 'live-http-admin', recentAt, 'published', admin.id);
  await add('live-http-colleague', recentAt, 'rejected');
  await decision('live-h-colleague', 'live-http-colleague', recentAt, 'rejected', colleague.id);
  const response = await request('/analytics');
  check(
    ((await response.json()) as { personal: { processed: number } }).personal.processed === 1,
    'Endpoint attributes personal data from session'
  );
  const scopedResponse = await request(`/analytics?days=7&userId=${encodeURIComponent(colleague.id)}`);
  const scoped = (await scopedResponse.json()) as { personal: { published: number; rejected: number } };
  check(
    scoped.personal.published === 1 && scoped.personal.rejected === 0,
    'Query parameters cannot select another reviewer'
  );
  await db.$client.query("delete from confessions where id in ('live-http-admin', 'live-http-colleague')");
  check(avatarStyleIds.length === 61, 'Backend exposes every installed avatar style');
  for (const style of avatarStyleIds) {
    const result = await app.handle(
      new Request('http://localhost/api/staff/me/onboarding', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ ...onboarding, avatar: { kind: 'dicebear', style, seed: 'catalog-test' } })
      })
    );
    check(result.status === 200, `Onboarding accepts ${style}`);
  }
  console.log(`Analytics integration: ${checks} checks passed (disposable PostgreSQL).`);
  if (process.env.BAS_ANALYTICS_UI_TEST) {
    // Keep realistic relative dates in the isolated fixture for browser QA.
    const offset = Date.now() - now.getTime();
    await db.$client.query(
      "update confessions set created_at=created_at+($1::bigint * interval '1 millisecond'), updated_at=updated_at+($1::bigint * interval '1 millisecond')",
      [offset]
    );
    await db.$client.query(
      "update confession_status_history set created_at=created_at+($1::bigint * interval '1 millisecond')",
      [offset]
    );
    // Seed a two-week chart without changing first-resolution test assertions above.
    const uiCats = ['cat-study', 'cat-love', 'cat-old'];
    for (let day = 0; day < 14; day++)
      for (let index = 0; index < 3 + (day % 6); index++) {
        const created = new Date(Date.now() - day * 86400000 - ((index * 5) % 24) * 3600000).toISOString();
        const id = `ui-${day}-${index}`;
        await add(id, created, index % 4 === 0 ? 'pending' : 'published', index % 3 === 0 ? 1 : 0);
        if (index % 5 !== 0)
          await db.$client.query('insert into confession_category_links(confession_id,category_id) values($1,$2)', [
            id,
            uiCats[(day + index) % uiCats.length]
          ]);
        if (index % 4 !== 0)
          await decision(
            `h-${id}`,
            id,
            created,
            index % 5 === 0 ? 'rejected' : 'published',
            index % 3 === 0 ? colleague.id : admin.id
          );
      }
    server = Bun.serve({ hostname: '127.0.0.1', port: 3347, fetch: (request) => app.handle(request) });
    console.log('Isolated UI API ready on 3347; SIGTERM cleans up.');
    await new Promise<void>((resolve) => {
      process.once('SIGTERM', resolve);
      process.once('SIGINT', resolve);
    });
  }
} finally {
  server?.stop(true);
  await database?.$client.end();
  await control.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await control.end();
}
