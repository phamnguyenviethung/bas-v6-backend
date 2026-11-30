import { asc, eq } from 'drizzle-orm';
import db from '@/lib/db/orm';
import { roles, rolePermissions, staffRoles } from '@/lib/db/schema/staff-schema';
import { grantsForRoles, requireSuperAdmin, staffTransaction, StaffError } from '../staff/staff.service';

import { effectivePermissions, isPermission, type PermissionCode } from '@/lib/access-control';
function validatePermissions(values?: string[]) {
  if (values && (new Set(values).size !== values.length || values.some((value) => !isPermission(value))))
    throw new StaffError(422, 'Permissions must be unique and belong to the static catalogue');
}
export const listRoles = async () => {
  const items = await db.select().from(roles).orderBy(asc(roles.code));
  const grants = await grantsForRoles(items.map(({ id }) => id));
  return {
    roles: items.map((role) => ({
      ...role,
      permissions: effectivePermissions(grants.filter((g) => g.roleId === role.id).map((g) => g.permissionCode))
    }))
  };
};
export async function createRole(
  input: { code: string; name: string; description?: string | null; permissions?: PermissionCode[] },
  actorId: string
) {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(input.code) || !input.name.trim())
    throw new StaffError(422, 'Enter a valid role code and name');
  validatePermissions(input.permissions);
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actorId);
    const [role] = await tx
      .insert(roles)
      .values({
        id: crypto.randomUUID(),
        code: input.code,
        name: input.name.trim(),
        description: input.description?.trim() || null
      })
      .returning();
    const permissions = effectivePermissions(input.permissions ?? []);
    if (permissions.length)
      await tx
        .insert(rolePermissions)
        .values(permissions.map((permissionCode) => ({ roleId: role!.id, permissionCode })));
    return { role: { ...role!, permissions } };
  });
}
export async function updateRole(
  id: string,
  input: { name?: string; description?: string | null; permissions?: PermissionCode[] },
  actorId: string
) {
  if (input.name !== undefined && !input.name.trim()) throw new StaffError(422, 'Role name cannot be empty');
  validatePermissions(input.permissions);
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actorId);
    const { permissions: requested, ...fields } = input;
    const patch = {
      ...fields,
      ...(input.name === undefined ? {} : { name: input.name.trim() }),
      ...(input.description === undefined ? {} : { description: input.description?.trim() || null })
    };
    const [role] = await tx
      .update(roles)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(roles.id, id))
      .returning();
    if (!role) throw new StaffError(404, 'Role not found');
    if (requested !== undefined) {
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
      const grants = effectivePermissions(requested);
      if (grants.length)
        await tx.insert(rolePermissions).values(grants.map((permissionCode) => ({ roleId: id, permissionCode })));
    }
    const permissions = effectivePermissions((await grantsForRoles([id], tx)).map((grant) => grant.permissionCode));
    return { role: { ...role, permissions } };
  });
}
export async function deleteRole(id: string, actorId: string) {
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actorId);
    const [role] = await tx.select().from(roles).where(eq(roles.id, id));
    if (!role) throw new StaffError(404, 'Role not found');
    if (['admin', 'staff'].includes(role.code)) throw new StaffError(403, 'System roles cannot be deleted');
    const [assignment] = await tx
      .select({ id: staffRoles.userId })
      .from(staffRoles)
      .where(eq(staffRoles.roleId, id))
      .limit(1);
    if (assignment) throw new StaffError(409, 'Remove this role from staff before deleting it');
    await tx.delete(roles).where(eq(roles.id, id));
    return { success: true };
  });
}
