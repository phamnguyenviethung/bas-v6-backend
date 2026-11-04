import { relations } from 'drizzle-orm';
import { index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth-schema';
import { staffProfiles } from './staff-schema';

/** Confession lifecycle. Stored as text to mirror auth-schema's `role` column. */
export type ConfessionStatus = 'pending' | 'published' | 'hidden' | 'rejected';

/** Kind of attached media. */
export type ConfessionMediaType = 'image' | 'video';

export const confessions = pgTable(
  'confessions',
  {
    id: text('id').primaryKey(),
    content: text('content').notNull(),
    status: text('status').$type<ConfessionStatus>().default('published').notNull(),
    // Denormalized media count so the feed can show "has media" / count without a join.
    mediaCount: integer('media_count').default(0).notNull(),
    // Anonymous tracking: visitor fingerprint + hashed ip + UA. Not shown to other users.
    visitorId: text('visitor_id'),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull()
  },
  (table) => [
    // Keyset cursor feed: order by (created_at, id) desc.
    index('confessions_created_at_idx').on(table.createdAt, table.id),
    index('confessions_status_idx').on(table.status),
    index('confessions_visitor_idx').on(table.visitorId),
    index('confessions_ip_hash_idx').on(table.ipHash)
  ]
);

export const confessionMedia = pgTable(
  'confession_media',
  {
    id: text('id').primaryKey(),
    confessionId: text('confession_id')
      .notNull()
      .references(() => confessions.id, { onDelete: 'cascade' }),
    type: text('type').$type<ConfessionMediaType>().notNull(),
    // Cloudinary public_id is the canonical handle for the asset.
    publicId: text('public_id').notNull(),
    url: text('url').notNull(),
    format: text('format'),
    width: integer('width'),
    height: integer('height'),
    bytes: integer('bytes'),
    // Video duration in seconds; null for images.
    duration: integer('duration'),
    position: integer('position').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [index('confession_media_confession_idx').on(table.confessionId, table.position)]
);

/**
 * Audit trail: one row per confession status change. The first row (creation)
 * has a null `fromStatus`; `changedBy` is null when the system changes status.
 */
export const confessionStatusHistory = pgTable(
  'confession_status_history',
  {
    id: text('id').primaryKey(),
    confessionId: text('confession_id')
      .notNull()
      .references(() => confessions.id, { onDelete: 'cascade' }),
    // null on the very first record (creation) — there is no prior status.
    fromStatus: text('from_status').$type<ConfessionStatus>(),
    toStatus: text('to_status').$type<ConfessionStatus>().notNull(),
    // The user who made the change. Null when the system changes it (e.g. creation).
    changedBy: text('changed_by').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason'),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [index('confession_status_history_confession_idx').on(table.confessionId, table.createdAt)]
);

export const confessionsRelations = relations(confessions, ({ many }) => ({
  media: many(confessionMedia),
  statusHistory: many(confessionStatusHistory)
}));

export const confessionMediaRelations = relations(confessionMedia, ({ one }) => ({
  confession: one(confessions, {
    fields: [confessionMedia.confessionId],
    references: [confessions.id]
  })
}));

export const confessionStatusHistoryRelations = relations(confessionStatusHistory, ({ one }) => ({
  staff: one(staffProfiles, {
    fields: [confessionStatusHistory.changedBy],
    references: [staffProfiles.userId]
  }),
  confession: one(confessions, {
    fields: [confessionStatusHistory.confessionId],
    references: [confessions.id]
  })
}));
