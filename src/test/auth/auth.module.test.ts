import { describe, test, expect, beforeEach } from 'bun:test';
import { authModule } from '@/modules/auth/auth.module';
import { authApi, authState, makeApiError, resetAllMocks } from './_mocks';

beforeEach(resetAllMocks);

const BASE = 'http://localhost/auth';

/** Drive the Elysia app in-memory, no socket. */
const call = (path: string, init?: RequestInit) => authModule.handle(new Request(`${BASE}${path}`, init));

const json = (res: Response): Promise<any> => res.json();

/** Authenticated request helper (adds the test auth marker). */
const authed = (path: string, init: RequestInit = {}) =>
  call(path, { ...init, headers: { 'x-test-auth': 'ok', ...(init.headers ?? {}) } });

const postLogin = (body: unknown) =>
  call('/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });

describe('POST /login', () => {
  test('200 returns the token + user and forwards auth headers', async () => {
    authState.result = { token: 'tok', user: { id: 'u1' } };
    authState.loginHeaders = { 'set-auth-token': 'st-1', 'set-auth-jwt': 'jwt-1' };
    const res = await postLogin({ email: 'a@b.com', password: 'secret123' });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.token).toBe('tok');
    expect(res.headers.get('set-auth-token')).toBe('st-1');
    expect(res.headers.get('set-auth-jwt')).toBe('jwt-1');
    expect(authApi.signInEmail).toHaveBeenCalledTimes(1);
  });

  test('200 with rememberMe and no emitted auth headers', async () => {
    const res = await postLogin({ email: 'a@b.com', password: 'secret123', rememberMe: false });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-auth-jwt')).toBeNull();
  });

  test('422 (VALIDATION) on an invalid email', async () => {
    const res = await postLogin({ email: 'nope', password: 'secret123' });
    expect(res.status).toBe(422);
  });

  test('422 (VALIDATION) when password is missing', async () => {
    const res = await postLogin({ email: 'a@b.com' });
    expect(res.status).toBe(422);
  });
});

describe('auth guard (private routes)', () => {
  test('401 without the auth marker', async () => {
    const routes: [string, RequestInit][] = [
      ['/logout', { method: 'POST' }],
      ['/me', {}],
      ['/token', {}],
      ['/sessions', {}],
      ['/sessions/tok-1', { method: 'DELETE' }]
    ];
    for (const [path, init] of routes) {
      const res = await call(path, init);
      expect(res.status).toBe(401);
    }
  });
});

describe('POST /logout', () => {
  test('200 with the auth marker', async () => {
    const res = await authed('/logout', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(authApi.signOut).toHaveBeenCalledTimes(1);
  });
});

describe('GET /me', () => {
  test('200 returns the current session', async () => {
    authState.result = { session: { id: 's1' }, user: { id: 'u1' } };
    const res = await authed('/me');
    expect(res.status).toBe(200);
    expect(authApi.getSession).toHaveBeenCalledTimes(1);
  });
});

describe('GET /token', () => {
  test('200 returns a fresh JWT', async () => {
    authState.result = { token: 'jwt-1' };
    const res = await authed('/token');
    expect(res.status).toBe(200);
    expect((await json(res)).token).toBe('jwt-1');
    expect(authApi.getToken).toHaveBeenCalledTimes(1);
  });
});

describe('GET /sessions', () => {
  test('200 lists the sessions', async () => {
    authState.result = { sessions: [] };
    const res = await authed('/sessions');
    expect(res.status).toBe(200);
    expect(authApi.listSessions).toHaveBeenCalledTimes(1);
  });
});

describe('DELETE /sessions/:token', () => {
  test('200 revokes a session', async () => {
    const res = await authed('/sessions/tok-1', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(authApi.revokeSession).toHaveBeenCalledTimes(1);
  });
});

describe('error mapping (onError)', () => {
  test('APIError → its statusCode + message', async () => {
    authState.error = makeApiError(401, 'Invalid email or password');
    const res = await postLogin({ email: 'a@b.com', password: 'secret123' });
    expect(res.status).toBe(401);
    expect((await json(res)).message).toBe('Invalid email or password');
  });

  test('a non-APIError → 500 fallback', async () => {
    authState.error = new Error('boom');
    const res = await authed('/me');
    expect(res.status).toBe(500);
    expect((await json(res)).message).toBe('Internal server error');
  });
});
