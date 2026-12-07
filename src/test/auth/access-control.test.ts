import { expect, mock, test } from 'bun:test';
import { Elysia } from 'elysia';
import { effectivePermissions, hasPermission, hasRole, isPermission, PERMISSION_CODES } from '@/lib/access-control';
import { createAccessGuards, permissionDenied } from '@/lib/access-guards';
import type { ResolvedSession } from '@/lib/session-resolver';
import { moderationModule } from '@/modules/confession/moderation.module';
import { confessionModule } from '@/modules/confession/confession.module';
import { categoryModule } from '@/modules/confession-categories/category.module';
import { faqModule } from '@/modules/faqs/faq.module';
import { appearanceModule } from '@/modules/appearance/appearance.module';
import { feedbackModule } from '@/modules/feedback/feedback.module';
import { permissionsModule } from '@/modules/permissions/permissions.module';

test('union is deduplicated, manage implies read, unknown grants fail closed, Super Admin bypasses role checks', () => {
  expect(
    effectivePermissions(['content:manage', 'confessions:manage', 'feedback:read', 'content:manage', 'unknown'])
  ).toEqual(PERMISSION_CODES);
  expect(effectivePermissions([], true)).toEqual(PERMISSION_CODES);
  expect(effectivePermissions([])).toEqual([]);
  expect(isPermission('*')).toBe(false);
  expect(hasPermission({ roles: ['admin'] }, 'confessions:read')).toBe(false);
  expect(hasPermission({ permissions: ['confessions:manage'] }, 'confessions:read')).toBe(true);
  expect(hasPermission({ permissions: ['confessions:manage', 'content:manage'] }, 'feedback:read')).toBe(false);
  expect(hasPermission({ permissions: ['feedback:read'] }, 'feedback:read')).toBe(true);
  expect(hasRole({ isSuperAdmin: true }, ['admin'])).toBe(true);
  expect(hasRole({ roles: ['administrator'] }, ['admin'])).toBe(false);
  expect(hasRole({ roles: ['writer', 'reader'] }, ['reader'])).toBe(true);
});

test('production guard composition protects each private route and never leaks to public siblings', async () => {
  let identity: ResolvedSession | null = null;
  const guards = createAccessGuards(async () => identity);
  const writes = mock(() => ({ success: true }));
  const app = new Elysia()
    .use(new Elysia().get('/public', () => 'public'))
    .use(
      new Elysia()
        .use(guards.permitted('confessions:read'))
        .get('/read', () => 'read')
        .post('/write', writes, { beforeHandle: ({ session }) => permissionDenied(session, 'confessions:manage') })
    )
    .use(new Elysia().use(guards.superAdmin()).get('/system', () => 'system'))
    .use(new Elysia().use(guards.permitted('content:manage')).get('/faq', () => 'faq'))
    .use(new Elysia().get('/public-after', () => 'public'));
  const call = (path: string, method = 'GET') => app.handle(new Request(`http://localhost${path}`, { method }));
  const base = {
    sub: 'u',
    roles: ['admin'],
    onboardingCompleted: true,
    isSuperAdmin: false,
    permissions: []
  } satisfies ResolvedSession;
  expect((await call('/read')).status).toBe(401);
  for (const [grants, expected] of [
    [[], [403, 403, 403, 403]],
    [['confessions:read'], [200, 403, 403, 403]],
    [['confessions:manage'], [200, 200, 403, 403]],
    [['content:manage'], [403, 403, 403, 200]],
    [
      ['confessions:read', 'content:manage'],
      [200, 403, 403, 200]
    ]
  ] as const) {
    identity = { ...base, permissions: effectivePermissions(grants) };
    expect([
      (await call('/read')).status,
      (await call('/write', 'POST')).status,
      (await call('/system')).status,
      (await call('/faq')).status
    ]).toEqual([...expected]);
  }
  expect(writes).toHaveBeenCalledTimes(1);
  identity = { ...base, roles: [], isSuperAdmin: true };
  expect((await call('/system')).status).toBe(200);
  expect((await call('/write', 'POST')).status).toBe(200);
  identity.onboardingCompleted = false;
  expect(await (await call('/write', 'POST')).json()).toMatchObject({ code: 'ONBOARDING_REQUIRED' });
  identity = null;
  expect(await (await call('/write', 'POST')).json()).toMatchObject({ code: 'UNAUTHORIZED' });
  expect((await call('/public')).status).toBe(200);
  expect((await call('/public-after')).status).toBe(200);
});

const app = new Elysia()
  .use(moderationModule)
  .use(confessionModule)
  .use(categoryModule)
  .use(faqModule)
  .use(appearanceModule)
  .use(feedbackModule)
  .use(permissionsModule);
function call(path: string, method = 'GET', body?: unknown, permissions = '', superAdmin = false, loggedIn = true) {
  return app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        ...(loggedIn ? { 'x-test-auth': 'ok' } : {}),
        'x-test-role': 'admin',
        'x-test-permissions': permissions,
        'x-test-super-admin': String(superAdmin),
        ...(body ? { 'content-type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    })
  );
}
test('every existing CFS write including legacy APIs rejects read-only grants', async () => {
  for (const [path, method, body] of [
    ['/admin/confessions/approve', 'POST', { ids: ['post'] }],
    ['/admin/confessions/post/status', 'PATCH', { status: 'published' }],
    ['/admin/confessions/post/categories', 'PUT', { categoryIds: [] }],
    ['/admin/confessions/post/classification/retry', 'POST', undefined],
    ['/admin/confessions/post/ai-highlight', 'POST', undefined],
    ['/confessions/post/status', 'PATCH', { status: 'hidden' }]
  ] as const) {
    const response = await call(path, method, body, 'confessions:read');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'PERMISSION_DENIED' });
  }
});
test('admin role alone cannot read CFS; categories mutations and appearance require the flag even with all permissions', async () => {
  for (const path of [
    '/admin/confessions/',
    '/admin/confessions/summary',
    '/admin/confessions/analytics',
    '/admin/confessions/pending-insights',
    '/admin/confessions/post',
    '/admin/confessions/post/history',
    '/confessions/',
    '/confessions/post',
    '/confessions/post/history',
    '/admin/confession-categories/'
  ])
    expect((await call(path)).status).toBe(403);
  expect((await call('/admin/confession-categories/', 'POST', { name: 'x' }, PERMISSION_CODES.join(','))).status).toBe(
    403
  );
  expect((await call('/admin/confession-categories/post', 'PATCH', { name: 'x' }, 'confessions:manage')).status).toBe(
    403
  );
  expect((await call('/admin/confession-categories/post', 'DELETE', undefined, 'confessions:manage')).status).toBe(403);
  expect((await call('/admin/site-appearance', 'GET', undefined, PERMISSION_CODES.join(','))).status).toBe(403);
  expect((await call('/admin/faqs', 'GET', undefined, 'confessions:manage')).status).toBe(403);
  expect((await call('/admin/feedback/', 'GET', undefined, 'confessions:manage,content:manage')).status).toBe(403);
});
test('catalogue is authenticated, static and contains implication metadata', async () => {
  expect((await call('/permissions/', 'GET', undefined, '', false, false)).status).toBe(401);
  const response = await call('/permissions/');
  expect(response.status).toBe(200);
  expect(((await response.json()) as { permissions: unknown[] }).permissions).toContainEqual(
    expect.objectContaining({ code: 'confessions:manage', includes: ['confessions:read'] })
  );
});
