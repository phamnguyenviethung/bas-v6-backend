import { beforeEach, expect, mock, test } from 'bun:test';
import { StaffError } from '@/modules/staff/staff.rules';
const at = new Date('2026-01-01T00:00:00Z');
const user = {
  isSuperAdmin: false,
  permissions: [],
  id: 'u1',
  name: 'Staff',
  email: 'staff@example.test',
  emailVerified: false,
  image: null,
  createdAt: at,
  updatedAt: at,
  profile: {
    userId: 'u1',
    nickname: null,
    description: null,
    onboardingCompleted: true,
    onboardingCompletedAt: at,
    dobUndisclosed: true,
    sexUndisclosed: true,
    generation: null,
    dob: null,
    sex: null,
    isActive: true,
    workingStatus: 'active',
    createdAt: at,
    updatedAt: at
  },
  roles: []
};
const calls = {
  importStaff: mock(async (_emails: string[], _actor: string) => ({ imported: ['new@example.test'], skipped: [] })),
  listStaff: mock(async (_query: unknown) => ({ users: [user], total: 1, limit: 20, offset: 0 })),
  getStaff: mock(async (_id: string) => ({ user })),
  createStaff: mock(async (_body: unknown, _actor: string) => ({ user })),
  updateStaff: mock(async (_id: string, _body: unknown, _actor: string) => ({ user })),
  setStaffRoles: mock(async (_id: string, _roles: string[], _actor: string) => ({ user })),
  deleteStaff: mock(async (_id: string, _actor: string) => ({ success: true }))
};
mock.module('@/modules/staff/staff.service', () => ({
  ...calls,
  StaffError,
  staffTransaction: async () => {
    throw new Error('Not used in route mocks');
  }
}));
const { staffModule } = await import('@/modules/staff/staff.module');
beforeEach(() => Object.values(calls).forEach((fn) => fn.mockClear()));
const call = (path: string, method = 'GET', body?: unknown, role = 'admin', authenticated = true) =>
  staffModule.handle(
    new Request(`http://localhost/staff${path}`, {
      method,
      headers: {
        ...(authenticated ? { 'x-test-auth': 'ok', 'x-test-role': role } : {}),
        ...(body ? { 'content-type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    })
  );
test('current profile is available to staff; management stays admin-only', async () => {
  expect((await call('/me', 'GET', undefined, 'staff')).status).toBe(200);
  expect((await call('/', 'GET', undefined, 'staff')).status).toBe(403);
  expect((await call('/', 'GET', undefined, 'admin', false)).status).toBe(401);
});
test('typed CRUD and role replacement forward the authenticated actor', async () => {
  expect((await call('/')).status).toBe(200);
  expect((await call('/u1')).status).toBe(200);
  expect((await call('/', 'POST', { name: 'N', email: 'new@example.test', roleIds: [] })).status).toBe(200);
  expect(calls.createStaff.mock.calls[0]?.[1]).toBe('test-user');
  expect((await call('/u1', 'PATCH', { profile: { isActive: false, generation: 6 } })).status).toBe(200);
  expect((await call('/u1/roles', 'PUT', { roleIds: ['r1', 'r2'] })).status).toBe(200);
  expect(calls.setStaffRoles).toHaveBeenCalledWith('u1', ['r1', 'r2'], 'test-user');
  expect((await call('/u1', 'DELETE')).status).toBe(200);
});
test('invalid profile fields and duplicate role IDs are rejected', async () => {
  expect((await call('/', 'POST', { name: 'N', email: 'bad' })).status).toBe(422);
  expect((await call('/u1', 'PATCH', { profile: { generation: 1.5 } })).status).toBe(422);
  expect((await call('/u1/roles', 'PUT', { roleIds: ['same', 'same'] })).status).toBe(422);
  expect((await call('/u1', 'PATCH', { data: { role: 'admin' } })).status).toBe(422);
});
test('legacy role and session routes no longer exist', async () => {
  expect((await call('/u1/role', 'PATCH', { role: 'admin' })).status).toBe(404);
  expect((await call('/u1/sessions')).status).toBe(404);
});
