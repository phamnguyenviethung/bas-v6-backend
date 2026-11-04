import { eq } from 'drizzle-orm';
import db from './db/orm';
import { roles, staffProfiles, staffRoles } from './db/schema/staff-schema';

export enum Role {
  STAFF = 'staff',
  ADMIN = 'admin'
}
export async function loadStaffAccess(userId: string) {
  const [profile] = await db
    .select({ isActive: staffProfiles.isActive, onboardingCompleted: staffProfiles.onboardingCompleted })
    .from(staffProfiles)
    .where(eq(staffProfiles.userId, userId));
  if (!profile?.isActive) return null;
  const assigned = await db
    .select({ code: roles.code })
    .from(staffRoles)
    .innerJoin(roles, eq(staffRoles.roleId, roles.id))
    .where(eq(staffRoles.userId, userId));
  return { sub: userId, onboardingCompleted: profile.onboardingCompleted, roles: assigned.map((role) => role.code) };
}
