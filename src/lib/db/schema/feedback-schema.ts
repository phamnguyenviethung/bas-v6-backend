import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const feedback = pgTable(
  'feedback',
  {
    id: text('id').primaryKey(),
    rating: integer('rating').notNull(),
    message: text('message'),
    visitorId: text('visitor_id'),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [
    check('feedback_rating_range', sql`${table.rating} >= 1 and ${table.rating} <= 5`),
    index('feedback_created_at_idx').on(table.createdAt, table.id),
    index('feedback_rating_idx').on(table.rating),
    index('feedback_visitor_idx').on(table.visitorId),
    index('feedback_ip_hash_idx').on(table.ipHash)
  ]
);
