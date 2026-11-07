import { Elysia, status, t } from 'elysia';
import { superAdmin } from '@/lib/auth-guard';
import { StaffError } from '../staff/staff.rules';
import { permissionsSchema } from '../permissions/permissions.schema';
import { roleSchema } from '../staff/staff.schema';
import { createRole, deleteRole, listRoles, updateRole } from './roles.service';

export const rolesModule = new Elysia({ name: 'modules.roles', prefix: '/roles' })
  .onError(({ error }) => {
    if (error instanceof StaffError) return status(error.status, { message: error.message });
  })
  .use(superAdmin())
  .get('/', listRoles, {
    response: t.Object({ roles: t.Array(roleSchema) }),
    detail: { summary: 'List roles', tags: ['Roles'] }
  })
  .post('/', ({ body, session }) => createRole(body, session.sub), {
    body: t.Object(
      {
        code: t.String({ pattern: '^[a-z][a-z0-9_-]{0,63}$' }),
        name: t.String({ minLength: 1, maxLength: 200 }),
        description: t.Optional(t.Nullable(t.String({ maxLength: 1000 }))),
        permissions: t.Optional(permissionsSchema)
      },
      { additionalProperties: false }
    ),
    response: t.Object({ role: roleSchema }),
    detail: { summary: 'Create role', tags: ['Roles'] }
  })
  .patch('/:id', ({ params, body, session }) => updateRole(params.id, body, session.sub), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    body: t.Object(
      {
        name: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
        description: t.Optional(t.Nullable(t.String({ maxLength: 1000 }))),
        permissions: t.Optional(permissionsSchema)
      },
      { additionalProperties: false, minProperties: 1 }
    ),
    response: t.Object({ role: roleSchema }),
    detail: { summary: 'Update role name and description', tags: ['Roles'] }
  })
  .delete('/:id', ({ params, session }) => deleteRole(params.id, session.sub), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    response: t.Object({ success: t.Boolean() }),
    detail: { summary: 'Delete unused custom role', tags: ['Roles'] }
  });
