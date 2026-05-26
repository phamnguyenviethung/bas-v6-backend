import { describe, test, expect, beforeEach } from 'bun:test';
import { staffModule } from '@/modules/staff/staff.module';
import { authApi, authState, makeApiError, resetAllMocks } from './_mocks';

beforeEach(resetAllMocks);

const BASE = 'http://localhost/staff';

/** Drive the Elysia app in-memory, no socket. */
const call = (path: string, init?: RequestInit) => staffModule.handle(new Request(`${BASE}${path}`, init));

const json = (res: Response): Promise<any> => res.json();

/** Authenticated request helper (adds the test auth marker). */
const authed = (path: string, init: RequestInit = {}) =>
  call(path, { ...init, headers: { 'x-test-auth': 'ok', ...(init.headers ?? {}) } });

const sendJson = (method: string, path: string, body: unknown) =>
  authed(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });

describe('auth guard', () => {
  test('401 on every route without the auth marker', async () => {
    // Bodies are valid so the 401 comes from the guard, not body validation.
    const jsonInit = (method: string, body: unknown): RequestInit => ({
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const routes: [string, RequestInit][] = [
      ['/', {}],
      ['/u1', {}],
      ['/', jsonInit('POST', { email: 'a@b.com', name: 'Ann' })],
      ['/u1', jsonInit('PATCH', { data: { name: 'New' } })],
      ['/u1', { method: 'DELETE' }],
      ['/u1/role', jsonInit('PATCH', { role: 'admin' })],
      ['/u1/sessions', {}],
      ['/u1/sessions', { method: 'DELETE' }],
      ['/sessions/tok-1', { method: 'DELETE' }]
    ];
    for (const [path, init] of routes) {
      const res = await call(path, init);
      expect(res.status).toBe(401);
    }
  });
});

describe('GET / (list)', () => {
  test('200 and returns the auth.api result', async () => {
    authState.result = { users: [{ id: 'u1' }], total: 1 };
    const res = await authed('/?limit=10&searchValue=jane');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.users).toHaveLength(1);
    expect(authApi.listUsers).toHaveBeenCalledTimes(1);
  });
});

describe('GET /:id (get one)', () => {
  test('200 with the resolved user', async () => {
    authState.result = { user: { id: 'u1' } };
    const res = await authed('/u1');
    expect(res.status).toBe(200);
    expect(authApi.getUser).toHaveBeenCalledTimes(1);
  });
});

describe('POST / (create)', () => {
  test('200 on a valid body', async () => {
    const res = await sendJson('POST', '/', {
      email: 'a@b.com',
      name: 'Ann',
      password: 'secret123',
      role: 'staff'
    });
    expect(res.status).toBe(200);
    expect(authApi.createUser).toHaveBeenCalledTimes(1);
  });

  test('422 (VALIDATION) when email is missing', async () => {
    const res = await sendJson('POST', '/', { name: 'Ann' });
    expect(res.status).toBe(422);
  });

  test('422 (VALIDATION) on an invalid role literal', async () => {
    const res = await sendJson('POST', '/', { email: 'a@b.com', name: 'Ann', role: 'root' });
    expect(res.status).toBe(422);
  });
});

describe('PATCH /:id (update)', () => {
  test('200 forwarding the data object', async () => {
    const res = await sendJson('PATCH', '/u1', { data: { name: 'New' } });
    expect(res.status).toBe(200);
    expect(authApi.adminUpdateUser).toHaveBeenCalledTimes(1);
  });
});

describe('DELETE /:id (remove)', () => {
  test('200 on delete', async () => {
    const res = await authed('/u1', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(authApi.removeUser).toHaveBeenCalledTimes(1);
  });
});

describe('PATCH /:id/role (set role)', () => {
  test('200 on a valid role', async () => {
    const res = await sendJson('PATCH', '/u1/role', { role: 'admin' });
    expect(res.status).toBe(200);
    expect(authApi.setRole).toHaveBeenCalledTimes(1);
  });

  test('422 on an invalid role', async () => {
    const res = await sendJson('PATCH', '/u1/role', { role: 'root' });
    expect(res.status).toBe(422);
  });
});

describe('sessions', () => {
  test('GET /:id/sessions → 200', async () => {
    authState.result = { sessions: [] };
    const res = await authed('/u1/sessions');
    expect(res.status).toBe(200);
    expect(authApi.listUserSessions).toHaveBeenCalledTimes(1);
  });

  test('DELETE /:id/sessions → 200 (revoke all)', async () => {
    const res = await authed('/u1/sessions', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(authApi.revokeUserSessions).toHaveBeenCalledTimes(1);
  });

  test('DELETE /sessions/:token → 200 (revoke one)', async () => {
    const res = await authed('/sessions/tok-1', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(authApi.revokeUserSession).toHaveBeenCalledTimes(1);
  });
});

describe('error mapping (onError)', () => {
  test('APIError → its statusCode + message', async () => {
    authState.error = makeApiError(409, 'User already exists');
    const res = await sendJson('POST', '/', { email: 'a@b.com', name: 'Ann' });
    expect(res.status).toBe(409);
    expect((await json(res)).message).toBe('User already exists');
  });

  test('a non-APIError → 500 fallback', async () => {
    authState.error = new Error('boom');
    const res = await authed('/');
    expect(res.status).toBe(500);
    expect((await json(res)).message).toBe('Internal server error');
  });
});
