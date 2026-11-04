import { asc, eq } from 'drizzle-orm';
import db from '@/lib/db/orm';
import { roles, staffRoles } from '@/lib/db/schema/staff-schema';
import { requireAdmin, staffTransaction, StaffError } from '../staff/staff.service';

export const listRoles = async () => ({ roles: await db.select().from(roles).orderBy(asc(roles.code)) });
export async function createRole(input: { code: string; name: string; description?: string | null }, actorId: string) {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(input.code) || !input.name.trim())
    throw new StaffError(422, 'Enter a valid role code and name');
  return staffTransaction(async (tx) => {
    await requireAdmin(tx, actorId);
    const [role] = await tx
      .insert(roles)
      .values({
        id: crypto.randomUUID(),
        code: input.code,
        name: input.name.trim(),
        description: input.description?.trim() || null
      })
      .returning();
    return { role: role! };
  });
}
export async function updateRole(id: string, input: { name?: string; description?: string | null }, actorId: string) {
  if (input.name !== undefined && !input.name.trim()) throw new StaffError(422, 'Role name cannot be empty');
  return staffTransaction(async (tx) => {
    await requireAdmin(tx, actorId);
    const patch = {
      ...input,
      ...(input.name === undefined ? {} : { name: input.name.trim() }),
      ...(input.description === undefined ? {} : { description: input.description?.trim() || null })
    };
    const [role] = await tx
      .update(roles)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(roles.id, id))
      .returning();
    if (!role) throw new StaffError(404, 'Role not found');
    return { role };
  });
}
export async function deleteRole(id: string, actorId: string) {
  return staffTransaction(async (tx) => {
    await requireAdmin(tx, actorId);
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
