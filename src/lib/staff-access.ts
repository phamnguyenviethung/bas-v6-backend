import { eq } from 'drizzle-orm';
import db from './db/orm';
import { users } from './db/schema/auth-schema';
import { roles, rolePermissions, staffProfiles, staffRoles } from './db/schema/staff-schema';
import { effectivePermissions } from './access-control';
export enum Role {
  STAFF = 'staff',
  ADMIN = 'admin'
}
export async function loadStaffAccess(userId: string) {
  // One statement gives roles, grants and flags a consistent database snapshot.
  const assigned = await db
    .select({
      isActive: staffProfiles.isActive,
      onboardingCompleted: staffProfiles.onboardingCompleted,
      isSuperAdmin: users.isSuperAdmin,
      role: roles.code,
      permission: rolePermissions.permissionCode
    })
    .from(users)
    .innerJoin(staffProfiles, eq(users.id, staffProfiles.userId))
    .leftJoin(staffRoles, eq(staffRoles.userId, users.id))
    .leftJoin(roles, eq(roles.id, staffRoles.roleId))
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(eq(users.id, userId));
  const profile = assigned[0];
  if (!profile?.isActive) return null;
  return {
    sub: userId,
    onboardingCompleted: profile.onboardingCompleted,
    isSuperAdmin: profile.isSuperAdmin,
    roles: [...new Set(assigned.flatMap(({ role }) => (role ? [role] : [])))],
    permissions: effectivePermissions(
      assigned.flatMap(({ permission }) => (permission ? [permission] : [])),
      profile.isSuperAdmin
    )
  };
}
