import { describe, test, expect, beforeEach } from 'bun:test';
import {
  createStaff,
  deleteStaff,
  getStaff,
  listStaff,
  listStaffSessions,
  revokeStaffSession,
  revokeStaffSessions,
  setStaffRole,
  updateStaff
} from '@/modules/staff/staff.service';
import { authApi, authState, makeApiError, resetAllMocks, Role } from './_mocks';

beforeEach(resetAllMocks);

const headers = new Headers({ 'x-test-auth': 'ok' });

describe('listStaff', () => {
  test('forwards the query + headers to auth.api.listUsers', async () => {
    const query = { limit: 10, searchValue: 'jane' };
    await listStaff(query, headers);
    expect(authApi.listUsers).toHaveBeenCalledTimes(1);
    expect(authApi.listUsers).toHaveBeenCalledWith({ query, headers });
  });
});

describe('getStaff', () => {
  test('wraps the id into a query and forwards headers', async () => {
    await getStaff('u1', headers);
    expect(authApi.getUser).toHaveBeenCalledWith({ query: { id: 'u1' }, headers });
  });
});

describe('createStaff', () => {
  test('forwards the body + headers to auth.api.createUser', async () => {
    const body = { email: 'a@b.com', name: 'Ann', role: Role.STAFF };
    await createStaff(body, headers);
    expect(authApi.createUser).toHaveBeenCalledWith({ body, headers });
  });
});

describe('updateStaff', () => {
  test('wraps userId + data into the body', async () => {
    const data = { name: 'New Name' };
    await updateStaff('u1', data, headers);
    expect(authApi.adminUpdateUser).toHaveBeenCalledWith({
      body: { userId: 'u1', data },
      headers
    });
  });
});

describe('deleteStaff', () => {
  test('wraps userId into the body', async () => {
    await deleteStaff('u1', headers);
    expect(authApi.removeUser).toHaveBeenCalledWith({ body: { userId: 'u1' }, headers });
  });
});

describe('setStaffRole', () => {
  test('wraps userId + role into the body', async () => {
    await setStaffRole('u1', Role.ADMIN, headers);
    expect(authApi.setRole).toHaveBeenCalledWith({ body: { userId: 'u1', role: Role.ADMIN }, headers });
  });
});

describe('listStaffSessions', () => {
  test('wraps userId into the body', async () => {
    await listStaffSessions('u1', headers);
    expect(authApi.listUserSessions).toHaveBeenCalledWith({ body: { userId: 'u1' }, headers });
  });
});

describe('revokeStaffSession', () => {
  test('wraps the session token into the body', async () => {
    await revokeStaffSession('tok-1', headers);
    expect(authApi.revokeUserSession).toHaveBeenCalledWith({
      body: { sessionToken: 'tok-1' },
      headers
    });
  });
});

describe('revokeStaffSessions', () => {
  test('wraps userId into the body', async () => {
    await revokeStaffSessions('u1', headers);
    expect(authApi.revokeUserSessions).toHaveBeenCalledWith({ body: { userId: 'u1' }, headers });
  });
});

describe('error propagation', () => {
  test('an APIError thrown by auth.api bubbles up unchanged', async () => {
    authState.error = makeApiError(403, 'Forbidden');
    await expect(listStaff({}, headers)).rejects.toMatchObject({ statusCode: 403 });
  });
});
