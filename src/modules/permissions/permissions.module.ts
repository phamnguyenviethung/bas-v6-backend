import { Elysia, t } from 'elysia';
import { authenticated } from '@/lib/auth-guard';
import { PERMISSIONS } from '@/lib/access-control';
import { permissionCodeSchema, permissionsSchema } from './permissions.schema';
export const permissionsModule = new Elysia({ name: 'modules.permissions', prefix: '/permissions' })
  .use(authenticated())
  .get(
    '/',
    () => ({ permissions: PERMISSIONS.map((permission) => ({ ...permission, includes: [...permission.includes] })) }),
    {
      response: t.Object({
        permissions: t.Array(
          t.Object({
            code: permissionCodeSchema,
            name: t.String(),
            description: t.String(),
            includes: permissionsSchema
          })
        )
      }),
      detail: { tags: ['Permissions'], summary: 'Read the static permission catalogue' }
    }
  );
