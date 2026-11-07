import { expect, mock, test } from 'bun:test';
import { resolveRequestSession, sessionHasRole } from '@/lib/session-resolver';
const request = new Request('http://localhost');
test('cookie identity resolves live roles and ignores cached or JWT roles', async () => {
  const jwtSession = mock(async () => ({ sub: 'stale', role: 'admin' }));
  const staffAccess = mock(async (id: string) => ({
    sub: id,
    roles: ['staff'],
    permissions: [],
    isSuperAdmin: false,
    onboardingCompleted: true
  }));
  expect(
    await resolveRequestSession(request, {
      webSession: async () => ({ user: { id: 'current', role: 'admin' } }),
      jwtSession,
      staffAccess
    })
  ).toEqual({ sub: 'current', roles: ['staff'], permissions: [], isSuperAdmin: false, onboardingCompleted: true });
  expect(jwtSession).not.toHaveBeenCalled();
  expect(staffAccess).toHaveBeenCalledWith('current');
});
test('JWT fallback also loads live access; inactive and deleted profiles are denied', async () => {
  const dependencies = {
    webSession: async () => null,
    jwtSession: async () => ({ sub: 'api', role: 'admin' }),
    staffAccess: async (id: string) => ({
      sub: id,
      roles: ['staff'],
      permissions: [],
      isSuperAdmin: false,
      onboardingCompleted: true
    })
  };
  expect(await resolveRequestSession(request, dependencies)).toEqual({
    sub: 'api',
    roles: ['staff'],
    permissions: [],
    isSuperAdmin: false,
    onboardingCompleted: true
  });
  expect(await resolveRequestSession(request, { ...dependencies, staffAccess: async () => null })).toBeNull();
  expect(await resolveRequestSession(request, { ...dependencies, jwtSession: async () => null })).toBeNull();
});
test('database/session lookup failures fail closed without falling back to token claims', async () => {
  const jwtSession = mock(async () => ({ sub: 'stale' }));
  await expect(
    resolveRequestSession(request, {
      webSession: async () => {
        throw new Error('DB offline');
      },
      jwtSession,
      staffAccess: async () => null
    })
  ).rejects.toThrow('DB offline');
  expect(jwtSession).not.toHaveBeenCalled();
});
test('role matching is exact and supports multiple assignments', () => {
  expect(sessionHasRole({ roles: ['staff', 'admin'] }, ['admin'])).toBe(true);
  expect(sessionHasRole({ roles: ['administrator'] }, ['admin'])).toBe(false);
  expect(sessionHasRole({}, ['admin'])).toBe(false);
  expect(sessionHasRole({ roles: [] }, ['staff', 'admin'])).toBe(false);
});
