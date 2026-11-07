import { Elysia, status } from 'elysia';
import { hasPermission, hasRole, type Access, type PermissionCode } from './access-control';
import type { ResolvedSession } from './session-resolver';
export function permissionDenied(session: Access, ...permissions: PermissionCode[]) {
  if (!permissions.every((permission) => hasPermission(session, permission)))
    return status(403, {
      code: 'PERMISSION_DENIED',
      message: 'Bạn chưa có quyền thực hiện thao tác này.',
      requiredPermissions: permissions
    });
}
export function superAdminDenied(session: Access) {
  if (!session.isSuperAdmin)
    return status(403, { code: 'SUPER_ADMIN_REQUIRED', message: 'Khu vực này chỉ dành cho Super Admin.' });
}
/** The production guards, injectable at the identity boundary for HTTP tests. */
export function createAccessGuards(getSession: (request: Request) => Promise<ResolvedSession | null>) {
  const authenticated = ({ allowIncompleteOnboarding = false }: { allowIncompleteOnboarding?: boolean } = {}) =>
    new Elysia({ name: `auth.guard.authenticated.${allowIncompleteOnboarding ? 'onboarding' : 'complete'}` })
      .guard({
        beforeHandle: async ({ request }) => {
          const session = await getSession(request);
          if (!session) return status(401, { code: 'UNAUTHORIZED', message: 'Unauthorized' });
          if (!allowIncompleteOnboarding && !session.onboardingCompleted)
            return status(403, {
              code: 'ONBOARDING_REQUIRED',
              message: 'Complete onboarding to access this workspace'
            });
        }
      })
      .resolve(async ({ request }) => {
        const session = await getSession(request);
        if (!session) throw new Error('Authenticated guard resolved without a valid session');
        return { session };
      })
      .as('scoped');
  const permitted = (...permissions: PermissionCode[]) =>
    new Elysia({ name: `auth.guard.permitted.${permissions.join('.')}` })
      .use(authenticated())
      .onBeforeHandle(({ session }) => permissionDenied(session, ...permissions))
      .as('scoped');
  const superAdmin = () =>
    new Elysia({ name: 'auth.guard.superAdmin' })
      .use(authenticated())
      .onBeforeHandle(({ session }) => superAdminDenied(session))
      .as('scoped');
  const authorized = (...roles: string[]) =>
    new Elysia({ name: `auth.guard.authorized.${roles.join('.')}` })
      .use(authenticated())
      .onBeforeHandle(({ session }) => {
        if (!hasRole(session, roles)) return status(403, { code: 'ROLE_REQUIRED', message: 'Forbidden' });
      })
      .as('scoped');
  return { authenticated, permitted, superAdmin, authorized };
}
