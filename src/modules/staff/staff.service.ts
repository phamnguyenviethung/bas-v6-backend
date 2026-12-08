import { and, asc, count, desc, eq, ilike, inArray, ne, sql } from 'drizzle-orm';
import { hashPassword } from 'better-auth/crypto';
import db from '@/lib/db/orm';
import { accounts, users } from '@/lib/db/schema/auth-schema';
import { roles, rolePermissions, staffProfiles, staffRoles } from '@/lib/db/schema/staff-schema';
import type { CreateStaffInput, ListStaffQuery, UpdateStaffInput } from './staff.schema';
import { StaffError, normalizeProfile, validateProfile, validateRoleIds } from './staff.rules';
import { effectivePermissions, type PermissionCode } from '@/lib/access-control';
export { StaffError } from './staff.rules';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Executor = typeof db | Transaction;
const identityColumns = {
  isSuperAdmin: users.isSuperAdmin,
  id: users.id,
  name: users.name,
  email: users.email,
  emailVerified: users.emailVerified,
  image: users.image,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
  profile: staffProfiles
};

type RoleWithPermissions = typeof roles.$inferSelect & { permissions: PermissionCode[] };
export async function grantsForRoles(ids: string[], executor: Executor = db) {
  return ids.length ? executor.select().from(rolePermissions).where(inArray(rolePermissions.roleId, ids)) : [];
}
async function roleMap(ids: string[], executor: Executor) {
  const map = new Map<string, RoleWithPermissions[]>();
  if (!ids.length) return map;
  const assignments = await executor
    .select({ userId: staffRoles.userId, role: roles })
    .from(staffRoles)
    .innerJoin(roles, eq(roles.id, staffRoles.roleId))
    .where(inArray(staffRoles.userId, ids))
    .orderBy(asc(roles.code));
  const grants = await grantsForRoles([...new Set(assignments.map(({ role }) => role.id))], executor);
  for (const assignment of assignments) {
    const role = {
      ...assignment.role,
      permissions: effectivePermissions(
        grants.filter((g) => g.roleId === assignment.role.id).map((g) => g.permissionCode)
      )
    };
    map.set(assignment.userId, [...(map.get(assignment.userId) ?? []), role]);
  }
  return map;
}
export function generateStaffMcpKey(): string {
  const entropy = crypto.randomUUID().replace(/-/g, '') + Math.random().toString(36).substring(2, 10);
  return `cfs_pat_${entropy}`;
}

export async function getStaff(id: string, executor: Executor = db, ensureMcpKey = true) {
  let [person] = await executor
    .select(identityColumns)
    .from(users)
    .innerJoin(staffProfiles, eq(users.id, staffProfiles.userId))
    .where(eq(users.id, id));
  if (!person) throw new StaffError(404, 'Staff member not found');

  if (ensureMcpKey && !person.profile.mcpApiKey) {
    const newKey = generateStaffMcpKey();
    await executor.update(staffProfiles).set({ mcpApiKey: newKey }).where(eq(staffProfiles.userId, id));
    person = {
      ...person,
      profile: {
        ...person.profile,
        mcpApiKey: newKey
      }
    };
  }

  const assigned = (await roleMap([id], executor)).get(id) ?? [];
  return {
    user: {
      ...person,
      roles: assigned,
      permissions: effectivePermissions(
        assigned.flatMap((role) => role.permissions),
        person.isSuperAdmin
      )
    }
  };
}

export async function regenerateMcpApiKey(userId: string, executor: Executor = db) {
  const newKey = generateStaffMcpKey();
  const [updated] = await executor
    .update(staffProfiles)
    .set({ mcpApiKey: newKey })
    .where(eq(staffProfiles.userId, userId))
    .returning({ userId: staffProfiles.userId });
  if (!updated) throw new StaffError(404, 'Staff member not found');
  return getStaff(userId, executor);
}
export async function listStaff(query: ListStaffQuery) {
  const { limit = 20, offset = 0 } = query;
  const conditions = [];
  if (query.searchValue?.trim()) {
    const value = query.searchValue.trim().replace(/[\\%_]/g, '\\$&');
    conditions.push(ilike(query.searchField === 'email' ? users.email : users.name, `%${value}%`));
  }
  if (query.roleId)
    conditions.push(
      inArray(
        users.id,
        db.select({ userId: staffRoles.userId }).from(staffRoles).where(eq(staffRoles.roleId, query.roleId))
      )
    );
  if (query.generation !== undefined) conditions.push(eq(staffProfiles.generation, query.generation));
  if (query.isActive !== undefined) conditions.push(eq(staffProfiles.isActive, query.isActive));
  if (query.workingStatus) conditions.push(eq(staffProfiles.workingStatus, query.workingStatus));
  const filter = and(...conditions);
  const sortColumn = {
    name: users.name,
    email: users.email,
    createdAt: users.createdAt,
    generation: staffProfiles.generation
  }[query.sortBy ?? 'createdAt'];
  const order = query.sortDirection === 'asc' ? asc : desc;
  // One snapshot keeps totals and items consistent while people/roles are changing.
  return db.transaction(
    async (tx) => {
      const [total] = await tx
        .select({ count: count() })
        .from(users)
        .innerJoin(staffProfiles, eq(users.id, staffProfiles.userId))
        .where(filter);
      const people = await tx
        .select(identityColumns)
        .from(users)
        .innerJoin(staffProfiles, eq(users.id, staffProfiles.userId))
        .where(filter)
        .orderBy(order(sortColumn), order(users.id))
        .limit(limit)
        .offset(offset);
      const assignments = await roleMap(
        people.map((user) => user.id),
        tx
      );
      return {
        users: people.map((user) => {
          const assigned = assignments.get(user.id) ?? [];
          return {
            ...user,
            roles: assigned,
            permissions: effectivePermissions(
              assigned.flatMap((role) => role.permissions),
              user.isSuperAdmin
            )
          };
        }),
        total: total?.count ?? 0,
        limit,
        offset
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
function pgCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return;
  if ('code' in error && typeof error.code === 'string') return error.code;
  return 'cause' in error ? pgCode(error.cause) : undefined;
}
export async function staffTransaction<T>(action: (tx: Transaction) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(async (tx) => {
      // Serialize access-changing writes, including role deletion, to protect the last Super Admin.
      await tx.execute(sql`select pg_advisory_xact_lock(180426, 1)`);
      return action(tx);
    });
  } catch (error) {
    if (pgCode(error) === '23505') throw new StaffError(409, 'Email or role code is already in use');
    if (pgCode(error) === '23503') throw new StaffError(409, 'This record is still in use');
    throw error;
  }
}
export async function requireSuperAdmin(tx: Transaction, actorId: string) {
  const [actor] = await tx
    .select({ id: users.id })
    .from(users)
    .innerJoin(staffProfiles, eq(users.id, staffProfiles.userId))
    .where(
      and(
        eq(users.id, actorId),
        eq(users.isSuperAdmin, true),
        eq(staffProfiles.isActive, true),
        eq(staffProfiles.onboardingCompleted, true)
      )
    );
  if (!actor) throw new StaffError(403, 'Super Admin access required');
}
async function ensureAnotherSuperAdmin(tx: Transaction, targetId: string) {
  const [other] = await tx
    .select({ id: users.id })
    .from(users)
    .innerJoin(staffProfiles, eq(users.id, staffProfiles.userId))
    .where(and(ne(users.id, targetId), eq(users.isSuperAdmin, true), eq(staffProfiles.isActive, true)))
    .limit(1);
  if (!other) throw new StaffError(409, 'At least one active Super Admin must remain');
}
async function checkedRoles(tx: Transaction, ids: string[]) {
  validateRoleIds(ids);
  const found = ids.length ? await tx.select().from(roles).where(inArray(roles.id, ids)) : [];
  if (found.length !== ids.length) throw new StaffError(422, 'One or more roles do not exist');
  return found;
}
export async function createStaff(input: CreateStaffInput, actorId?: string) {
  validateProfile(input.profile);
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new StaffError(422, 'Enter a name and valid email');
  if (input.password !== undefined && (input.password.length < 8 || input.password.length > 128))
    throw new StaffError(422, 'Password must contain 8–128 characters');
  const password = input.password === undefined ? undefined : await hashPassword(input.password);
  return staffTransaction(async (tx) => {
    if (actorId) await requireSuperAdmin(tx, actorId);
    else if (input.isSuperAdmin !== true) throw new StaffError(403, 'Local bootstrap requires Super Admin');
    let roleIds = input.roleIds;
    if (roleIds === undefined) {
      const [staff] = await tx.select().from(roles).where(eq(roles.code, 'staff'));
      if (!staff) throw new StaffError(409, 'Default staff role is missing; run migrations');
      roleIds = [staff.id];
    }
    await checkedRoles(tx, roleIds);
    const id = crypto.randomUUID();
    await tx.insert(users).values({ id, name, email, isSuperAdmin: input.isSuperAdmin ?? false });
    await tx.insert(staffProfiles).values({ ...normalizeProfile(input.profile), userId: id });
    if (password)
      await tx
        .insert(accounts)
        .values({ id: crypto.randomUUID(), userId: id, accountId: id, providerId: 'credential', password });
    if (roleIds.length) await tx.insert(staffRoles).values(roleIds.map((roleId) => ({ userId: id, roleId })));
    return getStaff(id, tx);
  });
}
export async function updateStaff(id: string, input: UpdateStaffInput, actorId: string) {
  validateProfile(input.profile);
  if (input.name !== undefined && !input.name.trim()) throw new StaffError(422, 'Name cannot be empty');
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actorId);
    const { user } = await getStaff(id, tx);
    if (input.profile?.isActive === false) {
      if (id === actorId) throw new StaffError(403, 'You cannot deactivate yourself');
      if (user.isSuperAdmin) await ensureAnotherSuperAdmin(tx, id);
    }
    if (input.isSuperAdmin === false && user.isSuperAdmin) {
      if (id === actorId) throw new StaffError(403, 'You cannot remove your own Super Admin flag');
      await ensureAnotherSuperAdmin(tx, id);
    }
    const identity: Partial<typeof users.$inferInsert> = {};
    if (input.isSuperAdmin !== undefined) identity.isSuperAdmin = input.isSuperAdmin;
    if (input.name !== undefined) identity.name = input.name.trim();
    if (input.email !== undefined && input.email.trim().toLowerCase() !== user.email) {
      identity.email = input.email.trim().toLowerCase();
      identity.emailVerified = false;
      // A linked Google identity must not silently acquire access under a different allowlisted email.
      await tx.delete(accounts).where(and(eq(accounts.userId, id), eq(accounts.providerId, 'google')));
    }
    if (Object.keys(identity).length) await tx.update(users).set(identity).where(eq(users.id, id));
    if (input.profile && Object.keys(input.profile).length)
      await tx
        .update(staffProfiles)
        .set({
          ...normalizeProfile(input.profile)!,
          ...(input.profile.dob !== undefined ? { dobUndisclosed: input.profile.dob === null } : {}),
          ...(input.profile.sex !== undefined ? { sexUndisclosed: input.profile.sex === null } : {})
        })
        .where(eq(staffProfiles.userId, id));
    return getStaff(id, tx);
  });
}
export async function setStaffRoles(id: string, roleIds: string[], actorId: string) {
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actorId);
    const { user } = await getStaff(id, tx);
    if (id === actorId) throw new StaffError(403, 'You cannot change your own roles');
    await checkedRoles(tx, roleIds);
    await tx.delete(staffRoles).where(eq(staffRoles.userId, id));
    if (roleIds.length) await tx.insert(staffRoles).values(roleIds.map((roleId) => ({ userId: id, roleId })));
    await tx.update(staffProfiles).set({ updatedAt: new Date() }).where(eq(staffProfiles.userId, id));
    return getStaff(id, tx);
  });
}
export async function deleteStaff(id: string, actorId: string) {
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actorId);
    if (id === actorId) throw new StaffError(403, 'You cannot delete yourself');
    const { user } = await getStaff(id, tx);
    if (user.isSuperAdmin) await ensureAnotherSuperAdmin(tx, id);
    await tx.delete(users).where(eq(users.id, id));
    return { success: true };
  });
}

/** Email-only Google allowlist import. Existing identities and their access are never changed. */
export async function importStaff(emails: string[], actorId: string) {
  if (!emails.length || emails.length > 100) throw new StaffError(422, 'Import 1–100 email addresses at a time');
  const normalized = [...new Set(emails.map((email) => email.trim().toLowerCase()))];
  if (normalized.some((email) => email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
    throw new StaffError(422, 'Enter valid email addresses');
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actorId);
    const [staffRole] = await tx.select().from(roles).where(eq(roles.code, 'staff'));
    if (!staffRole) throw new StaffError(409, 'Default staff role is missing; run migrations');
    const existing = await tx
      .select({ email: users.email })
      .from(users)
      .where(inArray(sql<string>`lower(${users.email})`, normalized));
    const existingEmails = new Set(existing.map((row) => row.email.toLowerCase()));
    const imported: string[] = [],
      skipped: string[] = [];
    for (const email of normalized) {
      if (existingEmails.has(email)) {
        skipped.push(email);
        continue;
      }
      const [created] = await tx
        .insert(users)
        .values({ id: crypto.randomUUID(), name: email, email })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id });
      if (!created) {
        skipped.push(email);
        continue;
      }
      await tx.insert(staffProfiles).values({ userId: created.id });
      await tx.insert(staffRoles).values({ userId: created.id, roleId: staffRole.id });
      imported.push(email);
    }
    return { imported, skipped };
  });
}
