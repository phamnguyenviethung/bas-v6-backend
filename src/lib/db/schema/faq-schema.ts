import { sql } from 'drizzle-orm';
import { check, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth-schema';
import type { FaqItem } from '@/modules/faqs/faq.schema';

export const siteFaqs = pgTable(
  'site_faqs',
  {
    id: text('id').primaryKey().default('confessions'),
    items: jsonb('items').$type<FaqItem[]>().notNull().default([]),
    revision: integer('revision').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' })
  },
  (table) => [
    check('site_faqs_singleton', sql`${table.id} = 'confessions'`),
    check('site_faqs_revision', sql`${table.revision} >= 0`),
    check('site_faqs_items_array', sql`jsonb_typeof(${table.items}) = 'array'`)
  ]
);
