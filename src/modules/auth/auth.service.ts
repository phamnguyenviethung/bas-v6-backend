import { auth } from '@/lib/auth';

/**
 * Auth for the current user, built on top of Better Auth's email/password +
 * session endpoints. Each function is a thin wrapper around `auth.api.*` that
 * forwards the caller's request `headers`, so Better Auth resolves the session
 * and runs its own validation. We never touch the users/sessions tables
 * directly — that would bypass hashing, hooks, and those checks.
 *
 * Input types are inferred from each `auth.api` endpoint so the route layer
 * builds bodies against Better Auth's own schema.
 */

type LoginBody = Parameters<typeof auth.api.signInEmail>[0]['body'];

/**
 * Sign in with email + password. `returnHeaders` so the route can forward the
 * `set-auth-token` / `set-auth-jwt` headers to the client for the bearer flow,
 * alongside the token + user in the body.
 */
export const login = (body: LoginBody, headers: Headers) =>
  auth.api.signInEmail({ body, headers, returnHeaders: true });

/** Sign out the current session. */
export const logout = (headers: Headers) => auth.api.signOut({ headers });

/** Resolve the current session + user (or null) for the bearer token. */
export const getCurrentSession = (headers: Headers) => auth.api.getSession({ headers });

/** Mint a fresh JWT for the current session (bearer flow refresh). */
export const getToken = (headers: Headers) => auth.api.getToken({ headers });

/** List the current user's active sessions. */
export const listMySessions = (headers: Headers) => auth.api.listSessions({ headers });

/** Revoke one of the current user's sessions by its token. */
export const revokeMySession = (token: string, headers: Headers) =>
  auth.api.revokeSession({ body: { token }, headers });
