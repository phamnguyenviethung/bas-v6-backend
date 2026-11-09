import { relations, sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth-schema';

export type StaffSex = 'male' | 'female' | 'other';
export type WorkingStatus = 'active' | 'inactive';
export const staffProfiles = pgTable(
  'staff_profiles',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    nickname: text('nickname'),
    description: text('description'),
    onboardingCompleted: boolean('onboarding_completed').default(false).notNull(),
    onboardingCompletedAt: timestamp('onboarding_completed_at'),
    dobUndisclosed: boolean('dob_undisclosed').default(false).notNull(),
    sexUndisclosed: boolean('sex_undisclosed').default(false).notNull(),
    generation: integer('generation'),
    dob: date('dob', { mode: 'string' }),
    sex: text('sex').$type<StaffSex>(),
    isActive: boolean('is_active').default(true).notNull(),
    workingStatus: text('working_status').$type<WorkingStatus>().default('active').notNull(),
    mcpApiKey: text('mcp_api_key').unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull()
  },
  (table) => [
    check('staff_generation_positive', sql`${table.generation} > 0`),
    check('staff_sex_valid', sql`${table.sex} in ('male', 'female', 'other')`),
    check('staff_working_status_valid', sql`${table.workingStatus} in ('active', 'inactive')`),
    index('staff_profiles_generation_idx').on(table.generation)
  ]
);
export const roles = pgTable('roles', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at')
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull()
});
export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: text('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionCode: text('permission_code').notNull()
  },
  (table) => [primaryKey({ columns: [table.roleId, table.permissionCode] })]
);
export const staffRoles = pgTable(
  'staff_roles',
  {
    userId: text('user_id')
      .notNull()
      .references(() => staffProfiles.userId, { onDelete: 'cascade' }),
    roleId: text('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' })
  },
  (table) => [primaryKey({ columns: [table.userId, table.roleId] }), index('staff_roles_role_id_idx').on(table.roleId)]
);
export const staffProfilesRelations = relations(staffProfiles, ({ one, many }) => ({
  user: one(users, { fields: [staffProfiles.userId], references: [users.id] }),
  roleAssignments: many(staffRoles)
}));
export const rolesRelations = relations(roles, ({ many }) => ({ assignments: many(staffRoles) }));
export const staffRolesRelations = relations(staffRoles, ({ one }) => ({
  profile: one(staffProfiles, { fields: [staffRoles.userId], references: [staffProfiles.userId] }),
  role: one(roles, { fields: [staffRoles.roleId], references: [roles.id] })
}));
