import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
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
