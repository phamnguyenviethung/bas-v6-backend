import { describe, test, expect, beforeEach } from 'bun:test';
import {
  getCurrentSession,
  getToken,
  listMySessions,
  login,
  logout,
  revokeMySession
} from '@/modules/auth/auth.service';
import { authApi, authState, makeApiError, resetAllMocks } from './_mocks';

beforeEach(resetAllMocks);

const headers = new Headers({ 'x-test-auth': 'ok' });

describe('login', () => {
  test('forwards the body + headers and requests headers back', async () => {
    const body = { email: 'a@b.com', password: 'secret123' };
    await login(body, headers);
    expect(authApi.signInEmail).toHaveBeenCalledWith({ body, headers, returnHeaders: true });
  });

  test('resolves to { headers, response }', async () => {
    authState.result = { token: 'tok', user: { id: 'u1' } };
    authState.loginHeaders = { 'set-auth-jwt': 'jwt-1' };
    const { headers: outHeaders, response } = await login({ email: 'a@b.com', password: 'secret123' }, headers);
    expect(outHeaders.get('set-auth-jwt')).toBe('jwt-1');
    expect(response.token).toBe('tok');
  });
});

describe('logout', () => {
  test('forwards headers to auth.api.signOut', async () => {
    await logout(headers);
    expect(authApi.signOut).toHaveBeenCalledWith({ headers });
  });
});

describe('getCurrentSession', () => {
  test('forwards headers to auth.api.getSession', async () => {
    await getCurrentSession(headers);
    expect(authApi.getSession).toHaveBeenCalledWith({ headers });
  });
});

describe('getToken', () => {
  test('forwards headers to auth.api.getToken', async () => {
    await getToken(headers);
    expect(authApi.getToken).toHaveBeenCalledWith({ headers });
  });
});

describe('listMySessions', () => {
  test('forwards headers to auth.api.listSessions', async () => {
    await listMySessions(headers);
    expect(authApi.listSessions).toHaveBeenCalledWith({ headers });
  });
});

describe('revokeMySession', () => {
  test('wraps the token into the body', async () => {
    await revokeMySession('tok-1', headers);
    expect(authApi.revokeSession).toHaveBeenCalledWith({ body: { token: 'tok-1' }, headers });
  });
});

describe('error propagation', () => {
  test('an APIError thrown by auth.api bubbles up unchanged', async () => {
    authState.error = makeApiError(401, 'Invalid credentials');
    await expect(login({ email: 'a@b.com', password: 'x' }, headers)).rejects.toMatchObject({
      statusCode: 401
    });
  });
});
