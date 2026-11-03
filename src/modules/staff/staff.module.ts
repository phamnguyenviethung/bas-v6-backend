import { Elysia, status, t } from 'elysia';
import { APIError } from 'better-auth/api';
import { authorized } from '@/lib/auth-guard';
import { Role } from '@/lib/auth';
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
} from './staff.service';
import { MAX_PAGE_SIZE } from './staff.constants';

/** Staff role union, sourced from the shared Role enum. */
const roleSchema = t.Union([t.Literal(Role.STAFF), t.Literal(Role.ADMIN)]);

/**
 * Staff (user) management. Every route is admin-only via `authorized(ADMIN)`,
 * and each handler forwards the request headers so Better Auth's admin plugin
 * re-checks the session and permissions server-side (defense in depth).
 */
const staffRoutes = new Elysia({ name: 'modules.staff.routes' })
  .use(authorized(Role.ADMIN))

  // List staff with search / pagination / sort / filter.
  .get('/', ({ query, request }) => listStaff(query, request.headers), {
    query: t.Object({
      searchValue: t.Optional(t.String()),
      searchField: t.Optional(t.Union([t.Literal('email'), t.Literal('name')])),
      searchOperator: t.Optional(t.Union([t.Literal('contains'), t.Literal('starts_with'), t.Literal('ends_with')])),
      limit: t.Optional(t.Integer({ minimum: 1, maximum: MAX_PAGE_SIZE })),
      offset: t.Optional(t.Integer({ minimum: 0 })),
      sortBy: t.Optional(t.String()),
      sortDirection: t.Optional(t.Union([t.Literal('asc'), t.Literal('desc')])),
      filterField: t.Optional(t.String()),
      filterValue: t.Optional(t.String()),
      filterOperator: t.Optional(
        t.Union([
          t.Literal('eq'),
          t.Literal('ne'),
          t.Literal('gt'),
          t.Literal('gte'),
          t.Literal('lt'),
          t.Literal('lte'),
          t.Literal('in'),
          t.Literal('not_in'),
          t.Literal('contains'),
          t.Literal('starts_with'),
          t.Literal('ends_with')
        ])
      )
    }),
    detail: { summary: 'List staff', tags: ['Staff'] }
  })

  // Single staff member by id.
  .get('/:id', ({ params, request }) => getStaff(params.id, request.headers), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    detail: { summary: 'Get a staff member by id', tags: ['Staff'] }
  })

  // Create a staff member.
  .post('/', ({ body, request }) => createStaff(body, request.headers), {
    body: t.Object({
      email: t.String({ format: 'email' }),
      name: t.String({ minLength: 1 }),
      password: t.Optional(t.String({ minLength: 1 })),
      role: t.Optional(roleSchema)
    }),
    detail: { summary: 'Create a staff member', tags: ['Staff'] }
  })

  // Update a staff member's fields.
  .patch('/:id', ({ params, body, request }) => updateStaff(params.id, body.data, request.headers), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    body: t.Object({ data: t.Record(t.String(), t.Any()) }),
    detail: { summary: 'Update a staff member', tags: ['Staff'] }
  })

  // Delete a staff member.
  .delete('/:id', ({ params, request }) => deleteStaff(params.id, request.headers), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    detail: { summary: 'Delete a staff member', tags: ['Staff'] }
  })

  // Change a staff member's role.
  .patch('/:id/role', ({ params, body, request }) => setStaffRole(params.id, body.role, request.headers), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    body: t.Object({ role: roleSchema }),
    detail: { summary: "Set a staff member's role", tags: ['Staff'] }
  })

  // List a staff member's sessions.
  .get('/:id/sessions', ({ params, request }) => listStaffSessions(params.id, request.headers), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    detail: { summary: "List a staff member's sessions", tags: ['Staff'] }
  })

  // Revoke all of a staff member's sessions.
  .delete('/:id/sessions', ({ params, request }) => revokeStaffSessions(params.id, request.headers), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    detail: { summary: "Revoke all of a staff member's sessions", tags: ['Staff'] }
  })

  // Revoke a single session by token.
  .delete('/sessions/:token', ({ params, request }) => revokeStaffSession(params.token, request.headers), {
    params: t.Object({ token: t.String({ minLength: 1 }) }),
    detail: { summary: 'Revoke a single staff session', tags: ['Staff'] }
  });

export const staffModule = new Elysia({
  name: 'modules.staff',
  prefix: '/staff'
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
  .use(staffRoutes);
