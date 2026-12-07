import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth-schema';

export const appearanceTargets = ['confessions', 'dashboard'] as const;
export type AppearanceTarget = (typeof appearanceTargets)[number];

export const themeIds = [
  'default',
  'xmas',
  'new-year',
  'tet',
  'womens-day',
  'graduation',
  'summer',
  'exam',
  'back-to-school',
  'teachers-day',
  'vietnam'
] as const;
export type ThemeId = (typeof themeIds)[number];
// Every preset except `default` has seasonal effects.
const effectThemeIds = themeIds.filter((id) => id !== 'default');
const sqlList = (ids: readonly string[]) => sql.raw(`(${ids.map((id) => `'${id}'`).join(', ')})`);
const allThemesSql = sqlList(themeIds);
const effectThemesSql = sqlList(effectThemeIds);

export const siteAppearance = pgTable(
  'site_appearance',
  {
    id: text('id').$type<AppearanceTarget>().primaryKey().default('confessions'),
    themeId: text('theme_id').$type<ThemeId>().notNull().default('default'),
    decorEnabled: boolean('decor_enabled').notNull().default(true),
    effectsEnabled: boolean('effects_enabled').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' })
  },
  (table) => [
    check('site_appearance_target', sql`${table.id} in ('confessions', 'dashboard')`),
    check('site_appearance_theme', sql`${table.themeId} in ${allThemesSql}`),
    check(
      'site_appearance_effects',
      sql`not ${table.effectsEnabled} or (${table.decorEnabled} and ${table.themeId} in ${effectThemesSql})`
    )
  ]
);

// Time-boxed overrides of site_appearance for every app; [starts_at, ends_at) ranges never overlap.
export const siteThemeSchedules = pgTable(
  'site_theme_schedules',
  {
    id: text('id').primaryKey(),
    themeId: text('theme_id').$type<ThemeId>().notNull(),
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
    index('site_theme_schedules_window_idx').on(table.startsAt, table.endsAt),
    check('site_theme_schedules_theme', sql`${table.themeId} in ${allThemesSql}`),
    check(
      'site_theme_schedules_effects',
      sql`not ${table.effectsEnabled} or (${table.decorEnabled} and ${table.themeId} in ${effectThemesSql})`
    ),
    check('site_theme_schedules_range', sql`${table.endsAt} > ${table.startsAt}`)
  ]
);
