import { auth } from '@/lib/auth';

/**
 * Staff management is just user management over Better Auth's `admin()` plugin.
 *
 * Every function is a thin wrapper around `auth.api.*` that forwards the
 * caller's request `headers`, so Better Auth resolves the admin session and
 * runs its own permission + input validation. We deliberately do NOT touch the
 * users table directly — that would bypass hashing, hooks, and those checks.
 *
 * Input types are inferred from each `auth.api` endpoint so the route layer
 * builds bodies/queries against Better Auth's own schema.
 */

type ListQuery = NonNullable<Parameters<typeof auth.api.listUsers>[0]>['query'];
type CreateBody = NonNullable<Parameters<typeof auth.api.createUser>[0]>['body'];
type UpdateData = NonNullable<Parameters<typeof auth.api.adminUpdateUser>[0]>['body']['data'];
type SetRoleBody = NonNullable<Parameters<typeof auth.api.setRole>[0]>['body'];

/** List staff with optional search / pagination / sort / filter. */
export const listStaff = (query: ListQuery, headers: Headers) => auth.api.listUsers({ query, headers });

/** Fetch a single staff member by id. */
export const getStaff = (id: string, headers: Headers) => auth.api.getUser({ query: { id }, headers });

/** Create a staff member (email + name required; optional password / role). */
export const createStaff = (body: CreateBody, headers: Headers) => auth.api.createUser({ body, headers });

/** Update arbitrary user fields (name, username, etc.). */
export const updateStaff = (userId: string, data: UpdateData, headers: Headers) =>
  auth.api.adminUpdateUser({ body: { userId, data }, headers });

/** Permanently delete a staff member (and their sessions + accounts). */
export const deleteStaff = (userId: string, headers: Headers) => auth.api.removeUser({ body: { userId }, headers });

/** Set a staff member's role. */
export const setStaffRole = (userId: string, role: SetRoleBody['role'], headers: Headers) =>
  auth.api.setRole({ body: { userId, role }, headers });

/** List a staff member's active sessions. */
export const listStaffSessions = (userId: string, headers: Headers) =>
  auth.api.listUserSessions({ body: { userId }, headers });

/** Revoke a single session by its token. */
export const revokeStaffSession = (sessionToken: string, headers: Headers) =>
  auth.api.revokeUserSession({ body: { sessionToken }, headers });

/** Revoke all of a staff member's sessions. */
export const revokeStaffSessions = (userId: string, headers: Headers) =>
  auth.api.revokeUserSessions({ body: { userId }, headers });
