import { Elysia, status, t } from 'elysia';
import { authenticated, authorized } from '@/lib/auth-guard';
import { Role } from '@/lib/staff-access';
import { createStaff, deleteStaff, getStaff, listStaff, setStaffRoles, StaffError, updateStaff } from './staff.service';
import {
  createStaffSchema,
  listStaffQuerySchema,
  roleIdsSchema,
  roleSchema,
  staffProfileSchema,
  staffUserSchema,
  updateStaffSchema,
  wrappedStaffSchema
} from './staff.schema';

const id = t.Object({ id: t.String({ minLength: 1 }) });
const adminRoutes = new Elysia({ name: 'modules.staff.admin' })
  .use(authorized(Role.ADMIN))
  .get('/', ({ query }) => listStaff(query), {
    query: listStaffQuerySchema,
    response: t.Object({ users: t.Array(staffUserSchema), total: t.Number(), limit: t.Number(), offset: t.Number() }),
    detail: { summary: 'List staff profiles and roles', tags: ['Staff'] }
  })
  .get('/:id', ({ params }) => getStaff(params.id), {
    params: id,
    response: wrappedStaffSchema,
    detail: { summary: 'Get staff', tags: ['Staff'] }
  })
  .post('/', ({ body, session }) => createStaff(body, session.sub), {
    body: createStaffSchema,
    response: wrappedStaffSchema,
    detail: { summary: 'Create staff', tags: ['Staff'] }
  })
  .patch('/:id', ({ params, body, session }) => updateStaff(params.id, body, session.sub), {
    params: id,
    body: updateStaffSchema,
    response: wrappedStaffSchema,
    detail: { summary: 'Update staff account and profile', tags: ['Staff'] }
  })
  .put('/:id/roles', ({ params, body, session }) => setStaffRoles(params.id, body.roleIds, session.sub), {
    params: id,
    body: t.Object({ roleIds: roleIdsSchema }, { additionalProperties: false }),
    response: wrappedStaffSchema,
    detail: { summary: 'Replace staff role assignments', tags: ['Staff'] }
  })
  .delete('/:id', ({ params, session }) => deleteStaff(params.id, session.sub), {
    params: id,
    response: t.Object({ success: t.Boolean() }),
    detail: { summary: 'Delete staff', tags: ['Staff'] }
  });

export const staffModule = new Elysia({ name: 'modules.staff', prefix: '/staff' })
  .onError(({ error, code }) => {
    if (error instanceof StaffError) return status(error.status, { message: error.message });
    if (code === 'VALIDATION' || code === 'NOT_FOUND') return;
    return status(500, { message: 'Internal server error' });
  })
  .model({ StaffUser: staffUserSchema, StaffProfile: staffProfileSchema, StaffRole: roleSchema })
  .use(
    new Elysia({ name: 'modules.staff.current' })
      .use(authenticated())
      .get('/me', ({ session }) => getStaff(session.sub), {
        response: wrappedStaffSchema,
        detail: { summary: 'Get current active staff profile and live roles', tags: ['Staff'] }
      })
  )
  .use(adminRoutes);
