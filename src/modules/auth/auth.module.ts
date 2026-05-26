import { Elysia, status, t } from 'elysia';
import { APIError } from 'better-auth/api';
import { authenticated } from '@/lib/auth-guard';
import { getCurrentSession, getToken, listMySessions, login, logout, revokeMySession } from './auth.service';

/** Headers Better Auth emits on sign-in that the bearer-JWT client needs. */
const AUTH_TOKEN_HEADERS = ['set-auth-token', 'set-auth-jwt'] as const;

const publicRoutes = new Elysia({ name: 'modules.auth.public' })
  // Email + password login. Forwards the set-auth-token / set-auth-jwt headers
  // and returns the token + user so the client can use the bearer flow.
  .post(
    '/login',
    async ({ body, set }) => {
      const { headers, response } = await login(body, new Headers());
      for (const name of AUTH_TOKEN_HEADERS) {
        const value = headers.get(name);
        if (value) set.headers[name] = value;
      }
      return response;
    },
    {
      body: t.Object({
        email: t.String({ format: 'email' }),
        password: t.String({ minLength: 1 }),
        rememberMe: t.Optional(t.Boolean())
      }),
      detail: { summary: 'Log in with email and password', tags: ['Auth'] }
    }
  )
  // Mint a fresh JWT for the current session (bearer flow refresh).
  .get('/token', ({ request }) => getToken(request.headers), {
    detail: { summary: 'Get a fresh JWT for the current session', tags: ['Auth'] }
  });

const privateRoutes = new Elysia({
  name: 'modules.auth.private',
  detail: { security: [{ bearerAuth: [] }] }
})
  .use(authenticated())

  // Sign out the current session.
  .post('/logout', ({ request }) => logout(request.headers), {
    detail: { summary: 'Log out the current session', tags: ['Auth'] }
  })

  // Current session + user.
  .get('/me', ({ request }) => getCurrentSession(request.headers), {
    detail: { summary: 'Get the current session', tags: ['Auth'] }
  })

  // The current user's active sessions.
  .get('/sessions', ({ request }) => listMySessions(request.headers), {
    detail: { summary: "List the current user's sessions", tags: ['Auth'] }
  })

  // Revoke one of the current user's sessions by token.
  .delete('/sessions/:token', ({ params, request }) => revokeMySession(params.token, request.headers), {
    params: t.Object({ token: t.String({ minLength: 1 }) }),
    detail: { summary: 'Revoke one of the current sessions', tags: ['Auth'] }
  });

export const authModule = new Elysia({
  name: 'modules.auth',
  prefix: '/auth'
})
  // Map Better Auth API errors to HTTP responses for every route below.
  .onError(({ error, code }) => {
    if (error instanceof APIError) {
      // `statusCode` is always the numeric HTTP code (`status` may be a string key).
      return status(error.statusCode, { message: error.body?.message ?? 'Request failed' });
    }
    // Let Elysia handle validation/not-found; re-surface everything else as 500.
    if (code === 'VALIDATION' || code === 'NOT_FOUND') return;
    return status(500, { message: 'Internal server error' });
  })
  .use(publicRoutes)
  .use(privateRoutes);
