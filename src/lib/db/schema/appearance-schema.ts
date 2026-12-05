import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth-schema';

export const appearanceTargets = ['confessions', 'dashboard'] as const;
export type AppearanceTarget = (typeof appearanceTargets)[number];

export const siteAppearance = pgTable(
  'site_appearance',
  {
    id: text('id').$type<AppearanceTarget>().primaryKey().default('confessions'),
    themeId: text('theme_id').$type<'default' | 'xmas'>().notNull().default('default'),
    decorEnabled: boolean('decor_enabled').notNull().default(true),
    effectsEnabled: boolean('effects_enabled').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' })
  },
  (table) => [
    check('site_appearance_target', sql`${table.id} in ('confessions', 'dashboard')`),
    check('site_appearance_theme', sql`${table.themeId} in ('default', 'xmas')`),
    check(
      'site_appearance_effects',
      sql`not ${table.effectsEnabled} or (${table.decorEnabled} and ${table.themeId} = 'xmas')`
    )
  ]
);

// Time-boxed overrides of site_appearance; [starts_at, ends_at) ranges never overlap within a target.
export const siteThemeSchedules = pgTable(
  'site_theme_schedules',
  {
    id: text('id').primaryKey(),
    target: text('target').$type<AppearanceTarget>().notNull(),
    themeId: text('theme_id').$type<'default' | 'xmas'>().notNull(),
    decorEnabled: boolean('decor_enabled').notNull(),
    effectsEnabled: boolean('effects_enabled').notNull(),
    label: text('label'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('site_theme_schedules_window_idx').on(table.target, table.startsAt, table.endsAt),
    check('site_theme_schedules_target', sql`${table.target} in ('confessions', 'dashboard')`),
    check('site_theme_schedules_theme', sql`${table.themeId} in ('default', 'xmas')`),
    check(
      'site_theme_schedules_effects',
      sql`not ${table.effectsEnabled} or (${table.decorEnabled} and ${table.themeId} = 'xmas')`
    ),
    check('site_theme_schedules_range', sql`${table.endsAt} > ${table.startsAt}`)
  ]
);
