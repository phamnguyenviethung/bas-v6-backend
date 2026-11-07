import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { migrateDatabase } from './migrate';

const original = process.env.DATABASE_URL;
if (!original) throw new Error('DATABASE_URL is required for disposable database tests');
const server = new URL(original);
if (!['localhost', '127.0.0.1', '[::1]'].includes(server.hostname))
  throw new Error('Integration tests require a local PostgreSQL server');
const control = new Pool({ connectionString: original, max: 1 });
const names: string[] = [];
let applicationDb: { $client: { end: () => Promise<void> } } | undefined;
let checks = 0;
let authServer: ReturnType<typeof Bun.serve> | undefined;
const originalFetch = globalThis.fetch;
function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks++;
}
async function fixture(label: string) {
  const name = `bas_staff_${label}_${crypto.randomUUID().replaceAll('-', '')}`;
  names.push(name);
  await control.query(`CREATE DATABASE "${name}"`);
  const url = new URL(original!);
  url.pathname = `/${name}`;
  return url.toString();
}
try {
  const legacyUrl = await fixture('legacy');
  const legacy = new Pool({ connectionString: legacyUrl });
  try {
    await legacy.query(await Bun.file(new URL('../drizzle/0000_baseline.sql', import.meta.url)).text());
    await legacy.query(`insert into users (id,name,email,role,banned) values
      ('legacy-admin','Existing Admin','existing@example.test','staff,admin',false),
      ('legacy-locked','Locked','locked@example.test','staff',true),
      ('legacy-custom','Custom','custom@example.test','custom',false)`);
    await legacy.query(
      "insert into accounts(id,account_id,provider_id,user_id,password,updated_at) values('old-account','legacy-admin','credential','legacy-admin','preserved-hash',now())"
    );
    await legacy.query(
      "insert into sessions(id,token,user_id,expires_at,updated_at) values('old-session','old-token','legacy-admin',now()+interval '1 day',now())"
    );
    await migrateDatabase(legacyUrl);
    check((await legacy.query('select * from staff_profiles')).rowCount === 3, 'Legacy profiles backfilled');
    check(
      (await legacy.query("select * from staff_profiles where user_id='legacy-locked'")).rows[0].is_active === false,
      'Legacy ban preserved'
    );
    check(
      (await legacy.query("select * from staff_roles where user_id='legacy-admin'")).rowCount === 2,
      'Legacy multi-role preserved'
    );
    check(
      (await legacy.query("select password from accounts where id='old-account'")).rows[0].password ===
        'preserved-hash',
      'Existing password preserved'
    );
    check((await legacy.query('select * from sessions')).rowCount === 0, 'Legacy sessions removed');
    await migrateDatabase(legacyUrl);
    check((await legacy.query('select * from staff_profiles')).rowCount === 3, 'Migration can run again safely');
  } finally {
    await legacy.end();
  }

  const freshUrl = await fixture('fresh');
  await migrateDatabase(freshUrl);
  process.env.DATABASE_URL = freshUrl;
  process.env.NODE_ENV = 'test';
  let authHandler: (request: Request) => Response | Promise<Response> = () => new Response('Starting', { status: 503 });
  authServer = Bun.serve({
    port: process.env.BAS_UI_TEST ? 3346 : 0,
    hostname: '127.0.0.1',
    fetch: (request) => authHandler(request)
  });
  process.env.BETTER_AUTH_URL = authServer.url.origin;
  process.env.BETTER_AUTH_SECRET = 'disposable-integration-only-secret-with-32-characters';
  process.env.GOOGLE_CLIENT_ID = 'fixture-google-client';
  process.env.GOOGLE_CLIENT_SECRET = 'fixture-google-secret';
  if (process.env.BAS_UI_TEST) process.env.DASHBOARD_URL = 'http://127.0.0.1:5236';
  const logger = (await import('../src/configs/logger.config')).default;
  for (const transport of [...logger.transports])
    if (transport.constructor.name !== 'Console') logger.remove(transport);
  const db = (await import('../src/lib/db/orm')).default;
  applicationDb = db;
  const service = await import('../src/modules/staff/staff.service');
  const roleService = await import('../src/modules/roles/roles.service');
  const { auth } = await import('../src/lib/auth');
  authHandler = (request) => auth.handler(request);
  const { loadStaffAccess } = await import('../src/lib/staff-access');
  const { createStaffAuth } = await import('../src/lib/staff-auth');
  const { drizzleAdapter } = await import('@better-auth/drizzle-adapter');
  const schema = await import('../src/lib/db/schema/auth-schema');
  const { staffModule } = await import('../src/modules/staff/staff.module');
  const { rolesModule } = await import('../src/modules/roles/roles.module');
  const { moderationModule } = await import('../src/modules/confession/moderation.module');
  const { categoryModule } = await import('../src/modules/confession-categories/category.module');
  const { confessionModule } = await import('../src/modules/confession/confession.module');
  const confessionService = await import('../src/modules/confession/confession.service');
  const { Elysia } = await import('elysia');
  const sqlClient = db.$client;
  const adminRole = 'role-admin',
    staffRole = 'role-staff';
  const admin = (
    await service.createStaff({
      name: 'Admin',
      email: 'admin@example.test',
      password: 'Integration-password-123',
      roleIds: [adminRole],
      isSuperAdmin: true
    })
  ).user;
  const { cors } = await import('@elysiajs/cors');
  const app = new Elysia()
    .use(cors({ origin: ['http://localhost:5236', 'http://127.0.0.1:5236'], credentials: true }))
    .mount(auth.handler)
    .group('/api', (api) =>
      api.use(staffModule).use(rolesModule).use(moderationModule).use(confessionModule).use(categoryModule)
    );
  authHandler = (request) => app.handle(request);
  function cookies(headers: Headers) {
    return headers
      .getSetCookie()
      .filter((value) => !value.includes('Max-Age=0'))
      .map((value) => value.split(';')[0])
      .join('; ');
  }
  const login = await auth.api.signInEmail({
    body: { email: admin.email, password: 'Integration-password-123' },
    returnHeaders: true
  });
  const cookie = cookies(login.headers);
  const headers = new Headers({ cookie });
  check(Boolean(cookie), 'Email login issues cookies');
  check((await auth.api.getSession({ headers }))?.user.id === admin.id, 'Production cookie accepted');
  check((await sqlClient.query('select * from sessions')).rowCount === 0, 'Login never writes session rows');
  const restarted = createStaffAuth({
    database: drizzleAdapter(db, { provider: 'pg', usePlural: true, schema }),
    isActiveStaff: async (id) => Boolean(await loadStaffAccess(id)),
    baseURL: process.env.BETTER_AUTH_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins: ['http://localhost:5235']
  });
  check(
    (await restarted.api.getSession({ headers }))?.user.id === admin.id,
    'Cookie survives auth instance recreation'
  );
  check(
    (await restarted.api.getSession({ headers, query: { disableCookieCache: true } })) === null,
    'No server-side session exists'
  );
  const broken = cookie.replace(/(session_data=)(.)/, (_, prefix, first) => `${prefix}${first === 'a' ? 'b' : 'a'}`);
  check((await auth.api.getSession({ headers: new Headers({ cookie: broken }) })) === null, 'Tampered cookie rejected');
  const second = await auth.api.signInEmail({
    body: { email: admin.email, password: 'Integration-password-123' },
    returnHeaders: true
  });
  const tokenPair = cookies(second.headers)
    .split('; ')
    .find((part) => part.includes('session_token='))!;
  const mismatched = cookie
    .split('; ')
    .map((part) => (part.includes('session_token=') ? tokenPair : part))
    .join('; ');
  check(
    (await auth.api.getSession({ headers: new Headers({ cookie: mismatched }) })) === null,
    'Cookie token binding rejects mixed sessions'
  );
  const clock = Date.now;
  try {
    Date.now = () => clock() + 8 * 60 * 60 * 1000 + 60_000;
    check(
      (await auth.api.getSession({ headers })) === null,
      'Expired encrypted cookie cannot fall back to server storage'
    );
  } finally {
    Date.now = clock;
  }
  const call = (path: string, method = 'GET', body?: unknown, token = cookie) =>
    app.handle(
      new Request(`http://localhost:3344/api${path}`, {
        method,
        headers: { cookie: token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      })
    );
  check((await call('/staff/me')).status === 200, 'Current staff endpoint is accessible');
  const adminOnboarding = {
    name: 'Admin Onboarded',
    nickname: 'Admin',
    description: 'Workspace administrator',
    dob: null,
    sex: null,
    dobUndisclosed: true,
    sexUndisclosed: true,
    avatar: { kind: 'existing' }
  };
  check((await call('/staff/')).status === 403, 'Unboarded admin cannot access management APIs');
  check((await call('/admin/confessions/summary')).status === 403, 'Unboarded admin cannot access moderation');
  check(
    (await call('/staff/me/onboarding', 'POST', { ...adminOnboarding, nickname: '   ' })).status === 422,
    'Onboarding rejects blank nickname'
  );
  check(
    (await call('/staff/me/onboarding', 'POST', { ...adminOnboarding, roleIds: ['role-staff'] })).status === 200 &&
      (await service.getStaff(admin.id)).user.roles[0]?.code === 'admin',
    'Onboarding cannot assign roles'
  );
  const completedAdmin = await call('/staff/me/onboarding', 'POST', adminOnboarding);
  check(completedAdmin.status === 200, 'Unboarded admin can complete own onboarding');
  const adminProfile = (await service.getStaff(admin.id)).user;
  check(
    adminProfile.profile.onboardingCompleted && adminProfile.profile.onboardingCompletedAt !== null,
    'Completion flag and time persist'
  );
  check(
    adminProfile.profile.description === adminOnboarding.description &&
      adminProfile.profile.dob === null &&
      adminProfile.profile.dobUndisclosed,
    'Description and explicit privacy choices persist'
  );
  const repeated = await call('/staff/me/onboarding', 'POST', {
    ...adminOnboarding,
    name: 'Should not replace',
    nickname: 'Other'
  });
  check(
    repeated.status === 200 && (await service.getStaff(admin.id)).user.name === adminOnboarding.name,
    'Retrying completed onboarding cannot overwrite the profile'
  );
  check(
    (await service.getStaff(admin.id)).user.profile.onboardingCompletedAt?.getTime() ===
      adminProfile.profile.onboardingCompletedAt?.getTime(),
    'Completion timestamp does not roll on retries'
  );
  const staff = (
    await service.createStaff(
      { name: 'Staff', email: 'staff@example.test', password: 'Integration-password-123' },
      admin.id
    )
  ).user;
  const importedResponse = await call('/staff/import', 'POST', {
    emails: ['new-import@example.test', 'NEW-IMPORT@example.test', staff.email]
  });
  check(importedResponse.status === 200, 'Admin can import staff with only email addresses');
  const importedResult = (await importedResponse.json()) as { imported: string[]; skipped: string[] };
  check(
    importedResult.imported.length === 1 && importedResult.skipped.length === 1,
    'Import deduplicates and skips existing staff'
  );
  const importedIdentity = (
    await sqlClient.query('select id,name from users where email=$1', ['new-import@example.test'])
  ).rows[0];
  const importedUser = (await service.getStaff(importedIdentity.id)).user;
  check(
    importedUser.name === 'new-import@example.test' &&
      !importedUser.profile.onboardingCompleted &&
      importedUser.roles[0]?.code === 'staff',
    'Imported user has default staff role and incomplete onboarding'
  );
  check(
    (await sqlClient.query('select * from accounts where user_id=$1', [importedIdentity.id])).rowCount === 0,
    'Email import creates no password or fabricated Google account'
  );
  check(
    (await call('/staff/import', 'POST', { emails: ['bad-email'] })).status === 422,
    'Invalid import is rejected before any insert'
  );
  check(
    (
      await call('/staff/import', 'POST', {
        emails: Array.from({ length: 101 }, (_, i) => `too-many-${i}@example.test`)
      })
    ).status === 422,
    'Import is limited to 100 email addresses'
  );

  check((await call('/staff/')).status === 200, 'Admin can list staff');
  check((await call('/roles/')).status === 200, 'Admin can list roles');
  check((await call('/staff/', 'GET', undefined, '')).status === 401, 'Anonymous staff access rejected');
  const staffLogin = await auth.api.signInEmail({
    body: { email: staff.email, password: 'Integration-password-123' },
    returnHeaders: true
  });
  const staffCookie = cookies(staffLogin.headers);
  check(
    (await call('/admin/confessions/summary', 'GET', undefined, staffCookie)).status === 403,
    'Unboarded staff cannot access workspace APIs'
  );
  check(
    (await call('/staff/me', 'GET', undefined, staffCookie)).status === 200,
    'Unboarded staff can read own profile'
  );
  const staffOnboarding = await call(
    '/staff/me/onboarding',
    'POST',
    {
      name: 'Staff Onboarded',
      nickname: 'Staff',
      description: null,
      dob: '2000-02-29',
      sex: 'other',
      dobUndisclosed: false,
      sexUndisclosed: false,
      avatar: { kind: 'dicebear', style: 'notionists', seed: 'integration-avatar' }
    },
    staffCookie
  );
  check(staffOnboarding.status === 200, 'Staff can complete onboarding with a DiceBear avatar');
  const onboardedStaff = (await service.getStaff(staff.id)).user;
  check(
    onboardedStaff.image === 'https://api.dicebear.com/10.x/notionists/svg?seed=integration-avatar',
    'DiceBear image URL is generated by the server'
  );
  check(
    onboardedStaff.profile.dob === '2000-02-29' && onboardedStaff.profile.sex === 'other',
    'Disclosed demographic values persist'
  );
  check(
    (await call('/staff/me/avatar', 'POST', undefined, staffCookie)).status !== 200,
    'Avatar uploads still require a valid multipart image after onboarding'
  );

  check((await call('/staff/', 'GET', undefined, staffCookie)).status === 403, 'Staff cookie cannot manage staff');
  // Real PostgreSQL + authenticated HTTP coverage for moderation metadata and live nicknames.
  check(
    (await call('/admin/confessions/approve', 'POST', { ids: ['missing'] }, staffCookie)).status === 403,
    'Default staff cannot moderate'
  );
  const moderator = (
    await roleService.createRole(
      { code: 'moderator', name: 'Moderator', permissions: ['confessions:manage'] },
      admin.id
    )
  ).role;
  await service.setStaffRoles(staff.id, [staffRole, moderator.id], admin.id);
  await service.updateStaff(staff.id, { profile: { nickname: ' Mây ' } }, admin.id);
  check((await service.getStaff(staff.id)).user.profile.nickname === 'Mây', 'Nickname is trimmed on save');
  const firstPost = await confessionService.createConfession({
    content: 'Một confession kiểm thử. '.repeat(8),
    media: [],
    fingerprint: { visitorId: 'integration-mine', ipHash: 'integration-ip', userAgent: 'integration' }
  });
  check(firstPost.statusAppliedBy.kind === 'system', 'Initial pending state is applied by system');
  check(
    firstPost.statusAppliedAt.getTime() === firstPost.createdAt.getTime(),
    'Initial status time equals submission time'
  );
  const secondPost = await confessionService.createConfession({
    content: 'Confession thứ hai. '.repeat(10),
    media: [],
    fingerprint: { visitorId: 'integration-other', ipHash: 'integration-ip-2', userAgent: 'integration' }
  });
  const approveResponse = await call('/admin/confessions/approve', 'POST', { ids: [firstPost.id] }, staffCookie);
  check(approveResponse.status === 200, 'Staff can approve pending posts through authenticated API');
  const readMine = async () => {
    const response = await call('/confessions/mine?visitorId=integration-mine', 'GET', undefined, '');
    check(response.status === 200, 'Mine remains accessible without a staff session');
    return ((await response.json()) as { items: any[] }).items[0];
  };
  const approvedPost = await readMine();
  check(
    approvedPost.status === 'published' && approvedPost.statusAppliedBy.nickname === 'Mây',
    'Mine returns current status and staff nickname'
  );
  const actualTransition = (
    await sqlClient.query(
      `select to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as applied_at from confession_status_history where confession_id=$1 and to_status=$2`,
      [firstPost.id, 'published']
    )
  ).rows[0];
  check(
    approvedPost.statusAppliedAt === actualTransition.applied_at,
    'Status time comes from the matching audit transition'
  );
  check(
    !JSON.stringify(approvedPost).includes(staff.id) && !JSON.stringify(approvedPost).includes(staff.email),
    'Mine does not expose staff account identity'
  );
  const staleApproval = await call(
    '/admin/confessions/approve',
    'POST',
    { ids: [firstPost.id, secondPost.id] },
    staffCookie
  );
  check(staleApproval.status === 409, 'Mixed stale and pending selection is rejected');
  check(
    (await confessionService.getModerationConfession(secondPost.id)).status === 'pending',
    'Failed batch rolls back pending posts'
  );
  await service.updateStaff(staff.id, { profile: { nickname: ' Nắng ' } }, admin.id);
  const renamedPost = await readMine();
  check(
    renamedPost.statusAppliedBy.nickname === 'Nắng' && renamedPost.statusAppliedAt === approvedPost.statusAppliedAt,
    'Nickname changes live without changing application time'
  );
  const historyResponse = await call(`/admin/confessions/${firstPost.id}/history`, 'GET', undefined, staffCookie);
  check(
    historyResponse.status === 200 && ((await historyResponse.json()) as any[])[0].actor.nickname === 'Nắng',
    'History uses current nickname'
  );
  const hiddenResponse = await call(
    `/admin/confessions/${firstPost.id}/status`,
    'PATCH',
    { status: 'hidden' },
    staffCookie
  );
  check(
    hiddenResponse.status === 200 && ((await hiddenResponse.json()) as any).statusAppliedBy.nickname === 'Nắng',
    'Single status edit returns actor metadata'
  );
  const hiddenPost = await readMine();
  check(hiddenPost.status === 'hidden', 'Mine reflects subsequent moderation decisions');
  const historyCount = (
    await sqlClient.query('select count(*)::int n from confession_status_history where confession_id=$1', [
      firstPost.id
    ])
  ).rows[0].n;
  await call(`/admin/confessions/${firstPost.id}/status`, 'PATCH', { status: 'hidden' }, staffCookie);
  check((await readMine()).statusAppliedAt === hiddenPost.statusAppliedAt, 'Same-status updates preserve status time');
  check(
    (
      await sqlClient.query('select count(*)::int n from confession_status_history where confession_id=$1', [
        firstPost.id
      ])
    ).rows[0].n === historyCount,
    'Same-status updates do not append audit rows'
  );
  await service.updateStaff(staff.id, { profile: { nickname: '  ' } }, admin.id);
  check((await readMine()).statusAppliedBy.nickname === null, 'Blank nickname clears public display');
  const deletedActor = (
    await service.createStaff(
      { name: 'Deleted actor', email: 'deleted-actor@example.test', profile: { nickname: 'Cũ' } },
      admin.id
    )
  ).user;
  await confessionService.approveConfessions([secondPost.id], deletedActor.id);
  await service.deleteStaff(deletedActor.id, admin.id);
  const orphan = await confessionService.getModerationConfession(secondPost.id);
  check(
    orphan.statusAppliedBy.kind === 'unknown' && orphan.statusAppliedAt !== null,
    'Deleted staff retains application time with unknown actor'
  );
  await sqlClient.query('delete from confession_status_history where confession_id=$1', [secondPost.id]);
  check(
    (await confessionService.getModerationConfession(secondPost.id)).statusAppliedAt === null,
    'Missing history is not inferred from updatedAt'
  );

  const staffToken = (await auth.api.getToken({ headers: new Headers({ cookie: staffCookie }) })).token;
  const jwtCall = () =>
    app.handle(new Request('http://localhost/api/staff/', { headers: { authorization: `Bearer ${staffToken}` } }));
  check((await jwtCall()).status === 403, 'JWT identity uses current staff permissions');
  check(staff.roles[0]?.code === 'staff', 'New staff defaults to staff role');
  await service.setStaffRoles(staff.id, [staffRole, adminRole], admin.id);
  check((await jwtCall()).status === 403, 'Admin role name alone grants no system access');
  await service.updateStaff(staff.id, { isSuperAdmin: true }, admin.id);
  check((await jwtCall()).status === 200, 'Existing JWT immediately receives newly assigned live permissions');
  check((await loadStaffAccess(staff.id))?.roles.length === 2, 'Multiple live roles applied');
  const list = await service.listStaff({ roleId: staffRole, limit: 20 });
  check(
    list.total === 2 && list.users.length === 2 && new Set(list.users.map((user) => user.id)).size === 2,
    'Role filtering does not duplicate people'
  );
  await assert.rejects(() => service.setStaffRoles(staff.id, [staffRole, staffRole], admin.id));
  checks++;
  await assert.rejects(() => service.setStaffRoles(staff.id, ['missing-role'], admin.id));
  checks++;
  check((await service.getStaff(staff.id)).user.roles.length === 2, 'Failed role replacement rolls back');
  await assert.rejects(() => service.deleteStaff(admin.id, admin.id));
  checks++;
  await assert.rejects(() => service.updateStaff(admin.id, { profile: { isActive: false } }, admin.id));
  checks++;
  await assert.rejects(() => service.setStaffRoles(admin.id, [], admin.id));
  checks++;
  await assert.rejects(() => roleService.deleteRole(adminRole, admin.id));
  checks++;
  const custom = (await roleService.createRole({ code: 'helper', name: 'Helper' }, admin.id)).role;
  await service.importStaff(['google@example.test'], admin.id);
  const googleId = (await sqlClient.query('select id from users where email=$1', ['google@example.test'])).rows[0].id;
  await service.setStaffRoles(googleId, [custom.id], admin.id);
  const googleOnly = (await service.getStaff(googleId)).user;
  check(
    (await sqlClient.query('select * from accounts where user_id=$1', [googleOnly.id])).rowCount === 0,
    'Google-only staff has no credential account'
  );
  // Mock only Google's HTTP endpoints. Better Auth still verifies signed ID tokens,
  // OAuth state, callback identity, account linking and the production session hooks.
  const { generateKeyPair, exportJWK, SignJWT } = await import('jose');
  const googleKeys = await generateKeyPair('RS256');
  const googlePublicKey = { ...(await exportJWK(googleKeys.publicKey)), kid: 'fixture-google-key', alg: 'RS256' };
  let googleEmail = googleOnly.email,
    googleVerified = true,
    googleSubject = 'fixture-google-subject',
    googleNonce: string | null = null;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json({ keys: [googlePublicKey] });
    if (url === 'https://oauth2.googleapis.com/token') {
      const idToken = await new SignJWT({
        sub: googleSubject,
        email: googleEmail,
        email_verified: googleVerified,
        name: 'Google Fixture',
        ...(googleNonce ? { nonce: googleNonce } : {})
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'fixture-google-key' })
        .setIssuer('https://accounts.google.com')
        .setAudience('fixture-google-client')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(googleKeys.privateKey);
      return Response.json({
        access_token: 'fixture-access',
        token_type: 'Bearer',
        expires_in: 3600,
        id_token: idToken
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  async function googleLogin() {
    const start = await auth.api.signInSocial({
      body: { provider: 'google', callbackURL: `${process.env.BETTER_AUTH_URL}/oauth-success` },
      returnHeaders: true
    });
    const target = new URL(start.response.url!);
    googleNonce = target.searchParams.get('nonce');
    const state = target.searchParams.get('state');
    check(Boolean(state), 'Google authorization includes OAuth state');
    return auth.handler(
      new Request(
        `${process.env.BETTER_AUTH_URL}/api/auth/callback/google?code=fixture&state=${encodeURIComponent(state!)}`,
        { headers: { cookie: cookies(start.headers) } }
      )
    );
  }
  const googleResult = await googleLogin();
  check(
    googleResult.headers.get('location')?.endsWith('/oauth-success'),
    `Known Google email signs in: ${googleResult.headers.get('location')}`
  );
  check(
    (await auth.api.getSession({ headers: new Headers({ cookie: cookies(googleResult.headers) }) }))?.user.id ===
      googleOnly.id,
    'Google uses existing staff identity'
  );
  await googleLogin();
  check(
    (await sqlClient.query("select * from accounts where provider_id='google' and user_id=$1", [googleOnly.id]))
      .rowCount === 1,
    'Repeat Google login does not duplicate linked accounts'
  );
  await assert.rejects(() => service.updateStaff(googleOnly.id, { email: admin.email }, admin.id));
  checks++;
  check(
    (await sqlClient.query("select * from accounts where provider_id='google' and user_id=$1", [googleOnly.id]))
      .rowCount === 1,
    'Conflicting email update rolls back the Google-account unlink'
  );
  check(
    (await service.getStaff(googleOnly.id)).user.email === googleOnly.email,
    'Failed identity update preserves the original email'
  );
  googleVerified = false;
  const unverified = await googleLogin();
  check(!cookies(unverified.headers).includes('session_data='), 'Unverified Google email receives no login cookie');
  googleVerified = true;
  googleEmail = 'unknown@example.test';
  googleSubject = 'unknown-google-subject';
  const unknown = await googleLogin();
  check(!unknown.headers.get('location')?.endsWith('/oauth-success'), 'Unknown Google email cannot sign up');
  check(
    (await sqlClient.query('select * from users where email=$1', [googleEmail])).rowCount === 0,
    'Unknown Google email creates no user'
  );
  googleEmail = googleOnly.email;
  googleSubject = 'fixture-google-subject';
  await service.updateStaff(googleOnly.id, { profile: { isActive: false } }, admin.id);
  const inactiveGoogle = await googleLogin();
  check(!cookies(inactiveGoogle.headers).includes('session_data='), 'Inactive Google staff receives no login cookie');
  globalThis.fetch = originalFetch;
  await assert.rejects(() => roleService.deleteRole(custom.id, admin.id));
  checks++;
  await service.setStaffRoles(googleOnly.id, [], admin.id);
  await roleService.deleteRole(custom.id, admin.id);
  check(
    !(await roleService.listRoles()).roles.some((role) => role.id === custom.id),
    'Unused custom role can be removed'
  );
  const before = (await sqlClient.query('select count(*)::int n from users')).rows[0].n;
  await assert.rejects(() =>
    service.createStaff({ name: 'Rollback', email: 'rollback@example.test', roleIds: ['missing'] }, admin.id)
  );
  checks++;
  check(
    (await sqlClient.query('select count(*)::int n from users')).rows[0].n === before,
    'Invalid creation leaves no orphan user'
  );
  await assert.rejects(() => service.updateStaff(staff.id, { profile: { dob: '2099-01-01' } }, admin.id));
  checks++;
  await assert.rejects(() => service.updateStaff(staff.id, { profile: { dob: '2025-02-30' } }, admin.id));
  checks++;
  await service.updateStaff(
    staff.id,
    { profile: { generation: 6, dob: '2000-01-02', sex: 'other', workingStatus: 'inactive' } },
    admin.id
  );
  check(Boolean(await loadStaffAccess(staff.id)), 'Working status does not implicitly lock access');
  await service.updateStaff(staff.id, { profile: { isActive: false } }, admin.id);
  check((await jwtCall()).status === 401, 'Existing JWT immediately loses access when profile is locked');
  check(
    (await call('/staff/me', 'GET', undefined, staffCookie)).status === 401,
    'Existing cookie immediately loses access when profile is locked'
  );
  check((await loadStaffAccess(staff.id)) === null, 'Inactive profile blocks live access');
  await assert.rejects(() =>
    auth.api.signInEmail({ body: { email: staff.email, password: 'Integration-password-123' } })
  );
  checks++;
  check((await call('/staff/sessions/old', 'DELETE')).status === 404, 'Old session-management routes removed');
  const out = await auth.api.signOut({ headers, returnHeaders: true });
  check(
    out.headers.getSetCookie().some((value) => value.includes('Max-Age=0')),
    'Logout clears cookie'
  );
  check((await sqlClient.query('select * from sessions')).rowCount === 0, 'All auth flows leave sessions table empty');
  const racerA = (
    await service.createStaff(
      { name: 'Racer A', email: 'racer-a@example.test', roleIds: [adminRole], isSuperAdmin: true },
      admin.id
    )
  ).user;
  const racerB = (
    await service.createStaff(
      { name: 'Racer B', email: 'racer-b@example.test', roleIds: [adminRole], isSuperAdmin: true },
      admin.id
    )
  ).user;
  await sqlClient.query('update staff_profiles set onboarding_completed=true where user_id=any($1)', [
    [racerA.id, racerB.id]
  ]);
  const race = await Promise.allSettled([
    service.updateStaff(racerA.id, { isSuperAdmin: false }, racerB.id),
    service.updateStaff(racerB.id, { isSuperAdmin: false }, racerA.id)
  ]);
  check(
    race.filter((result) => result.status === 'fulfilled').length === 1,
    'Concurrent mutations recheck admin authority under the transaction lock'
  );
  await service.deleteStaff(racerA.id, admin.id);
  await service.deleteStaff(racerB.id, admin.id);
  const categoryResponse = await call('/admin/confession-categories/', 'POST', {
    name: 'Học tập',
    description: 'Chia sẻ về học tập, thi cử và đời sống ở trường.'
  });
  check(categoryResponse.status === 201, 'Real admin cookie can create confession categories');
  const category = ((await categoryResponse.json()) as { category: { id: string } }).category;
  check((await call('/admin/confession-categories/')).status === 200, 'Real admin can list confession categories');
  const fixtureId = crypto.randomUUID();
  await sqlClient.query("insert into confessions(id,content,status) values($1,$2,'pending')", [
    fixtureId,
    'Mình muốn chia sẻ một chút về việc học gần đây. Cảm ơn các bạn đã cùng nhau ôn tập, động viên nhau trước kỳ thi. Mong mọi người luôn giữ sức khỏe và có thật nhiều niềm vui khi đến trường.'
  ]);
  check(
    (await call(`/admin/confessions/${fixtureId}/categories`, 'PUT', { categoryIds: [category.id] })).status === 200,
    'Real staff authorization supports manual assignment'
  );
  check(
    (await call(`/admin/confession-categories/${category.id}`, 'DELETE')).status === 409,
    'Used category deletion is restricted'
  );
  const categoryDetail = (await (await call(`/admin/confessions/${fixtureId}`)).json()) as {
    categories: { id: string }[];
    classification: { status: string };
  };
  check(
    categoryDetail.categories[0]?.id === category.id && categoryDetail.classification.status === 'manual',
    'Moderation projects categories and classification metadata'
  );
  console.log(`Staff integration: ${checks} checks passed (disposable PostgreSQL databases).`);
  if (process.env.BAS_UI_TEST) {
    console.log('UI fixture API ready at http://127.0.0.1:3346; SIGTERM cleans up both disposable databases.');
    await new Promise<void>((resolve) => {
      process.once('SIGTERM', resolve);
      process.once('SIGINT', resolve);
    });
  }
} finally {
  globalThis.fetch = originalFetch;
  authServer?.stop(true);
  await applicationDb?.$client.end();
  for (const name of names) await control.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await control.end();
}
