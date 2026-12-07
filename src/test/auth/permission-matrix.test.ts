import { describe, expect, test } from 'bun:test';
import { Elysia } from 'elysia';
import { appearanceModule } from '@/modules/appearance/appearance.module';
import { categoryModule } from '@/modules/confession-categories/category.module';
import { confessionModule } from '@/modules/confession/confession.module';
import { moderationModule } from '@/modules/confession/moderation.module';
import { faqModule } from '@/modules/faqs/faq.module';
import { feedbackModule } from '@/modules/feedback/feedback.module';
import { permissionsModule } from '@/modules/permissions/permissions.module';
import { rolesModule } from '@/modules/roles/roles.module';
import { staffModule } from '@/modules/staff/staff.module';

type Persona =
  | 'anonymous'
  | 'no-permission'
  | 'cfs-read'
  | 'cfs-manage'
  | 'content'
  | 'feedback-read'
  | 'multi-role'
  | 'admin-role-only'
  | 'super-admin'
  | 'not-onboarded';
type Need = 'authenticated' | 'cfs-read' | 'cfs-manage' | 'content' | 'feedback-read' | 'super-admin';

const personas: Record<Persona, Record<string, string>> = {
  anonymous: {},
  'no-permission': { 'x-test-role': 'custom', 'x-test-permissions': '', 'x-test-super-admin': 'false' },
  'cfs-read': { 'x-test-role': 'viewer', 'x-test-permissions': 'confessions:read', 'x-test-super-admin': 'false' },
  'cfs-manage': {
    'x-test-role': 'moderator',
    'x-test-permissions': 'confessions:manage',
    'x-test-super-admin': 'false'
  },
  content: { 'x-test-role': 'editor', 'x-test-permissions': 'content:manage', 'x-test-super-admin': 'false' },
  'feedback-read': { 'x-test-role': 'analyst', 'x-test-permissions': 'feedback:read', 'x-test-super-admin': 'false' },
  'multi-role': {
    'x-test-role': 'viewer,editor',
    'x-test-permissions': 'confessions:read,content:manage',
    'x-test-super-admin': 'false'
  },
  'admin-role-only': { 'x-test-role': 'admin', 'x-test-permissions': '', 'x-test-super-admin': 'false' },
  'super-admin': { 'x-test-role': 'none', 'x-test-permissions': '', 'x-test-super-admin': 'true' },
  'not-onboarded': { 'x-test-role': 'none', 'x-test-super-admin': 'true', 'x-test-onboarding': 'false' }
};

const grants: Record<Need, (persona: Persona) => boolean> = {
  authenticated: (p) => !['anonymous', 'not-onboarded'].includes(p),
  'cfs-read': (p) => ['cfs-read', 'cfs-manage', 'multi-role', 'super-admin'].includes(p),
  'cfs-manage': (p) => ['cfs-manage', 'super-admin'].includes(p),
  content: (p) => ['content', 'multi-role', 'super-admin'].includes(p),
  'feedback-read': (p) => ['feedback-read', 'super-admin'].includes(p),
  'super-admin': (p) => p === 'super-admin'
};

const app = new Elysia()
  .use(moderationModule)
  .use(confessionModule)
  .use(categoryModule)
  .use(faqModule)
  .use(feedbackModule)
  .use(appearanceModule)
  .use(permissionsModule)
  .use(rolesModule)
  .use(staffModule);

const noContent = { revision: 0, items: [] };
const routes: [Need, string, string, unknown?][] = [
  ['authenticated', 'GET', '/permissions/'],
  ['cfs-read', 'GET', '/admin/confessions/'],
  ['cfs-read', 'GET', '/admin/confessions/summary'],
  ['cfs-read', 'GET', '/admin/confessions/analytics'],
  ['cfs-read', 'GET', '/admin/confessions/pending-insights'],
  ['cfs-read', 'GET', '/admin/confessions/post'],
  ['cfs-read', 'GET', '/admin/confessions/post/history'],
  ['cfs-read', 'GET', '/confessions/'],
  ['cfs-read', 'GET', '/confessions/post'],
  ['cfs-read', 'GET', '/confessions/post/history'],
  ['cfs-read', 'GET', '/admin/confession-categories/'],
  ['cfs-manage', 'POST', '/admin/confessions/approve', { ids: ['post'] }],
  ['cfs-manage', 'PATCH', '/admin/confessions/post/status', { status: 'published' }],
  ['cfs-manage', 'PUT', '/admin/confessions/post/categories', { categoryIds: [] }],
  ['cfs-manage', 'POST', '/admin/confessions/post/classification/retry'],
  ['cfs-manage', 'POST', '/admin/confessions/post/ai-highlight'],
  ['cfs-manage', 'PATCH', '/confessions/post/status', { status: 'hidden' }],
  ['content', 'GET', '/admin/faqs'],
  ['content', 'PUT', '/admin/faqs', noContent],
  ['feedback-read', 'GET', '/admin/feedback/'],
  ['feedback-read', 'GET', '/admin/feedback/summary'],
  ['super-admin', 'POST', '/admin/confession-categories/', { name: 'x' }],
  ['super-admin', 'PATCH', '/admin/confession-categories/post', { name: 'x' }],
  ['super-admin', 'DELETE', '/admin/confession-categories/post'],
  ['super-admin', 'GET', '/admin/site-appearance'],
  ['super-admin', 'PUT', '/admin/site-appearance', { themeId: 'default', decorEnabled: false, effectsEnabled: false }],
  ['super-admin', 'GET', '/admin/appearance/schedules'],
  ['super-admin', 'DELETE', '/admin/appearance/schedules/s1'],
  ['super-admin', 'GET', '/roles/'],
  ['super-admin', 'POST', '/roles/', { code: 'helper', name: 'Helper', permissions: ['confessions:read'] }],
  ['super-admin', 'PATCH', '/roles/r1', { name: 'Renamed' }],
  ['super-admin', 'DELETE', '/roles/r1'],
  ['super-admin', 'GET', '/staff/'],
  ['super-admin', 'GET', '/staff/u1'],
  ['super-admin', 'POST', '/staff/import', { emails: ['new@example.test'] }],
  ['super-admin', 'POST', '/staff/', { name: 'New', email: 'new@example.test' }],
  ['super-admin', 'PATCH', '/staff/u1', { isSuperAdmin: true }],
  ['super-admin', 'PUT', '/staff/u1/roles', { roleIds: [] }],
  ['super-admin', 'DELETE', '/staff/u1']
];

function call(persona: Persona, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = persona === 'anonymous' ? {} : { 'x-test-auth': 'ok', ...personas[persona] };
  if (body) headers['content-type'] = 'application/json';
  return app.handle(
    new Request(`http://localhost${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })
  );
}

describe('permission matrix', () => {
  for (const [need, method, path, body] of routes) {
    describe(`${method} ${path} needs ${need}`, () => {
      for (const persona of Object.keys(personas) as Persona[]) {
        const allowed = grants[need](persona);
        test(`${persona} ${allowed ? 'passes the guard' : 'is rejected'}`, async () => {
          const response = await call(persona, method, path, body);
          if (allowed) {
            expect([401, 403]).not.toContain(response.status);
            return;
          }
          const expected = persona === 'anonymous' ? 401 : 403;
          expect(response.status).toBe(expected);
          const json = (await response.json()) as { code?: string };
          expect(json.code).toBe(
            persona === 'anonymous'
              ? 'UNAUTHORIZED'
              : persona === 'not-onboarded'
                ? 'ONBOARDING_REQUIRED'
                : need === 'super-admin' &&
                    !(path.startsWith('/admin/confession-categories') && !grants['cfs-read'](persona))
                  ? 'SUPER_ADMIN_REQUIRED'
                  : 'PERMISSION_DENIED'
          );
        });
      }
    });
  }

  // Category mutations sit behind the CFS read guard, so callers without it fail earlier with PERMISSION_DENIED.
  test('own-account endpoints stay open before onboarding, but not to anonymous callers', async () => {
    expect((await call('not-onboarded', 'GET', '/staff/me')).status).not.toBe(403);
    expect((await call('no-permission', 'GET', '/staff/me')).status).not.toBe(403);
    expect((await call('anonymous', 'GET', '/staff/me')).status).toBe(401);
  });

  test('public appearance stays public next to guarded admin routes', async () => {
    expect([401, 403]).not.toContain((await call('anonymous', 'GET', '/site-appearance')).status);
    expect([401, 403]).not.toContain((await call('anonymous', 'GET', '/faqs')).status);
    expect([401, 403]).not.toContain((await call('anonymous', 'POST', '/feedback', { rating: 5 })).status);
  });

  test('denied catalogue writes never reach the role service', async () => {
    const response = await call('admin-role-only', 'POST', '/roles/', {
      code: 'x',
      name: 'X',
      permissions: ['content:manage']
    });
    expect(response.status).toBe(403);
  });
});
