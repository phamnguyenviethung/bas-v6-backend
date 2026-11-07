import { t } from 'elysia';
import { PERMISSION_CODES, type PermissionCode } from '@/lib/access-control';
export const permissionCodeSchema = t.Enum(
  Object.fromEntries(PERMISSION_CODES.map((code) => [code, code])) as Record<PermissionCode, PermissionCode>,
  { title: 'PermissionCode' }
);
export const accessDeniedSchema = t.Object({
  code: t.String(),
  message: t.String(),
  requiredPermissions: t.Optional(t.Array(permissionCodeSchema))
});
export const permissionsSchema = t.Array(permissionCodeSchema, { uniqueItems: true });
