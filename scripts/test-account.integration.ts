import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { migrateDatabase } from './migrate';
const original = process.env.DATABASE_URL;
if (!original || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(original).hostname))
  throw new Error('Local DATABASE_URL required');
const control = new Pool({ connectionString: original, max: 1 });
const name = `bas_account_${crypto.randomUUID().replaceAll('-', '')}`;
const url = new URL(original);
url.pathname = `/${name}`;
let database: { $client: { end: () => Promise<void> } } | undefined;
let checks = 0;
function check(value: unknown, label: string) {
  assert.ok(value, label);
  checks++;
}
await control.query(`CREATE DATABASE "${name}"`);
try {
  await migrateDatabase(url.toString());
  process.env.DATABASE_URL = url.toString();
  process.env.NODE_ENV = 'test';
  process.env.BETTER_AUTH_SECRET = 'account-disposable-only-secret-at-least-32-chars';
  process.env.BETTER_AUTH_URL = 'http://localhost:3348';
  process.env.DASHBOARD_URL = 'http://localhost:5237';
  const logger = (await import('../src/configs/logger.config')).default;
  for (const transport of [...logger.transports])
    if (transport.constructor.name !== 'Console') logger.remove(transport);
  const db = (await import('../src/lib/db/orm')).default;
  database = db;
  const { createStaff, getStaff } = await import('../src/modules/staff/staff.service');
  const { completeOnboarding } = await import('../src/modules/staff/onboarding.service');
  const { staffModule } = await import('../src/modules/staff/staff.module');
  const { auth } = await import('../src/lib/auth');
  const { Elysia } = await import('elysia');
  const { cors } = await import('@elysiajs/cors');
  const { moderationModule } = await import('../src/modules/confession/moderation.module');
  const app = new Elysia()
    .use(cors({ origin: ['http://localhost:5237'], credentials: true }))
    .mount(auth.handler)
    .group('/api', (api) => api.use(staffModule).use(moderationModule));
  const password = 'Account-test-123';
  const admin = (
    await createStaff({ name: 'Admin', email: 'account-admin@example.test', password, roleIds: ['role-admin'] })
  ).user;
  const staff = (await createStaff({ name: 'Staff', email: 'account-staff@example.test', password }, admin.id)).user;
  const draft = {
    name: 'Nguyễn Minh Anh',
    nickname: 'Minh Anh',
    description: 'Ban đầu',
    dob: '2000-01-01',
    sex: 'other' as const,
    dobUndisclosed: false,
    sexUndisclosed: false,
    avatar: { kind: 'dicebear' as const, style: 'notionists' as const, seed: 'account-first' }
  };
  await completeOnboarding(staff.id, draft);
  const login = await auth.api.signInEmail({ body: { email: staff.email, password }, returnHeaders: true });
  const cookie = login.headers
    .getSetCookie()
    .filter((value) => !value.includes('Max-Age=0'))
    .map((value) => value.split(';')[0])
    .join('; ');
  const request = (body: unknown, authenticated = true) =>
    app.handle(
      new Request('http://localhost/api/staff/me', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', ...(authenticated ? { cookie } : {}) },
        body: JSON.stringify(body)
      })
    );
  const before = (await getStaff(staff.id)).user;
  type JsonStaff = Omit<typeof before, 'profile'> & {
    profile: Omit<typeof before.profile, 'onboardingCompletedAt'> & { onboardingCompletedAt: string | null };
  };
  type AccountResponse = { user: JsonStaff };
  const updated = {
    ...draft,
    name: '  Tên Mới  ',
    nickname: '  Mèo duyệt bài  ',
    description: '  Bio mới  ',
    dobUndisclosed: true,
    sexUndisclosed: true,
    avatar: { kind: 'dicebear', style: 'lorelei', seed: 'account-new' }
  };
  const result = await request(updated);
  check(result.status === 200, `Staff can update own profile: ${result.status}`);
  const saved = ((await result.json()) as AccountResponse).user;
  check(
    saved.id === staff.id &&
      saved.name === 'Tên Mới' &&
      saved.profile.nickname === 'Mèo duyệt bài' &&
      saved.profile.description === 'Bio mới',
    'Own identity persisted and trimmed'
  );
  check(
    saved.profile.dob === null &&
      saved.profile.sex === null &&
      saved.profile.dobUndisclosed &&
      saved.profile.sexUndisclosed,
    'Privacy choices clear demographics'
  );
  check(saved.image?.includes('/lorelei/svg?seed=account-new'), 'Library avatar updated');
  check(
    saved.email === before.email &&
      JSON.stringify(saved.roles) === JSON.stringify(before.roles) &&
      saved.profile.generation === before.profile.generation &&
      saved.profile.workingStatus === before.profile.workingStatus &&
      saved.profile.onboardingCompletedAt === before.profile.onboardingCompletedAt?.toISOString(),
    'Protected account and employment fields preserved'
  );
  const keep = await request({ ...draft, avatar: { kind: 'existing' } });
  check(
    keep.status === 200 && ((await keep.json()) as AccountResponse).user.image === saved.image,
    'Existing avatar retained'
  );
  check((await getStaff(admin.id)).user.name === 'Admin', 'Another account untouched');
  check((await request(updated, false)).status === 401, 'Anonymous request rejected');
  check((await request({ ...updated, name: '  ' })).status === 422, 'Blank identity rejected');
  check(
    (await request({ ...updated, avatar: { kind: 'upload', publicId: `bas/staff-avatars/${admin.id}/stolen` } }))
      .status === 422,
    'Foreign avatar rejected'
  );
  for (const extra of [
    { userId: admin.id },
    { roles: ['admin'] },
    { email: 'takeover@example.test' },
    { profile: { isActive: false } }
  ]) {
    const attempt = await request({ ...updated, ...extra });
    check([200, 422].includes(attempt.status), 'Extra fields are stripped or rejected');
    const protectedUser = (await getStaff(staff.id)).user;
    check(
      protectedUser.email === staff.email &&
        !protectedUser.roles.some((role) => role.code === 'admin') &&
        protectedUser.profile.isActive,
      'Extra fields cannot change privileges or protected identity'
    );
  }
  const inactive = await auth.api.signInEmail({ body: { email: admin.email, password }, returnHeaders: true });
  const adminCookie = inactive.headers
    .getSetCookie()
    .filter((value) => !value.includes('Max-Age=0'))
    .map((value) => value.split(';')[0])
    .join('; ');
  check(
    (
      await app.handle(
        new Request('http://localhost/api/staff/me', {
          method: 'PATCH',
          headers: { cookie: adminCookie, 'content-type': 'application/json' },
          body: JSON.stringify(updated)
        })
      )
    ).status === 403,
    'Incomplete account must onboard first'
  );
  await db.$client.query('update staff_profiles set is_active=false where user_id=$1', [staff.id]);
  check([401, 403].includes((await request(updated)).status), 'Inactive account cannot save');
  console.log(`Account integration passed (${checks} checks), disposable database only.`);
  if (process.env.ACCOUNT_QA_MODE === '1') {
    await db.$client.query('update staff_profiles set is_active=true where user_id=$1', [staff.id]);
    await db.$client.query('update staff_profiles set description=$1 where user_id=$2', [
      'Chuyên nhặt tâm sự, thỉnh thoảng nhặt luôn deadline. Một chiếc mèo thuộc biên chế BAS.',
      staff.id
    ]);
    for (let i = 0; i < 74; i++) {
      const at = new Date(Date.now() - (i % 24) * 86400000 - i * 100000);
      const postId = `qa-post-${i}`;
      const status = i < 53 ? 'published' : i < 65 ? 'hidden' : 'rejected';
      await db.$client.query(
        'insert into confessions(id,content,status,created_at,updated_at) values($1,$2,$3,$4,$4)',
        [postId, 'Tâm sự thử nghiệm '.repeat(10), status, at]
      );
      await db.$client.query(
        'insert into confession_status_history(id,confession_id,from_status,to_status,changed_by,created_at) values($1,$2,$3,$4,$5,$6)',
        [`history-${i}`, postId, 'pending', status, staff.id, at]
      );
    }
    const server = Bun.serve({ hostname: '127.0.0.1', port: 3348, fetch: app.fetch });
    console.log('Disposable account QA server ready at http://127.0.0.1:3348');
    await new Promise<void>((resolve) => {
      process.once('SIGTERM', resolve);
      process.once('SIGINT', resolve);
    });
    server.stop(true);
  }
} finally {
  await database?.$client.end();
  await control.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await control.end();
}
