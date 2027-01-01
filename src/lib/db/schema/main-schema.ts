import { relations } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './auth-schema';
import { staffProfiles } from './staff-schema';
import { CONFESSION_REACTIONS, type ConfessionReaction } from '../../../modules/confession/confession.constants';
import type { CategoryStyle } from '../../../modules/confession-categories/category.constants';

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
    // Set when the author hides the post from their own /mine list; moderation is unaffected.
    hiddenFromMineAt: timestamp('hidden_from_mine_at'),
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

export const confessionReactions = pgTable(
  'confession_reactions',
  {
    confessionId: text('confession_id')
      .notNull()
      .references(() => confessions.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reaction: text('reaction').$type<ConfessionReaction>().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull()
  },
  (table) => [
    primaryKey({ columns: [table.confessionId, table.userId] }),
    index('confession_reactions_confession_reaction_idx').on(table.confessionId, table.reaction),
    check(
      'confession_reactions_reaction_valid',
      sql`${table.reaction} in (${sql.join(
        CONFESSION_REACTIONS.map((code) => sql.raw(`'${code}'`)),
        sql`, `
      )})`
    )
  ]
);

export const confessionsRelations = relations(confessions, ({ many }) => ({
  media: many(confessionMedia),
  statusHistory: many(confessionStatusHistory),
  categoryLinks: many(confessionCategoryLinks),
  reactions: many(confessionReactions)
}));

export const confessionReactionsRelations = relations(confessionReactions, ({ one }) => ({
  confession: one(confessions, {
    fields: [confessionReactions.confessionId],
    references: [confessions.id]
  })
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

export const confessionCategories = pgTable(
  'confession_categories',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    icon: text('icon'),
    color: text('color'),
    style: text('style').$type<CategoryStyle>(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull()
  },
  (table) => [uniqueIndex('confession_categories_name_unique').on(sql`lower(btrim(${table.name}))`)]
);

/** One saved AI summary/highlight per confession; regenerating overwrites it. */
export const confessionAiHighlights = pgTable('confession_ai_highlights', {
  confessionId: text('confession_id')
    .primaryKey()
    .references(() => confessions.id, { onDelete: 'cascade' }),
  summary: text('summary').notNull(),
  highlights: jsonb('highlights').$type<{ text: string; kind: 'sensitive' | 'key'; reason: string }[]>().notNull(),
  model: text('model').notNull(),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull()
});

export const confessionCategoryLinks = pgTable(
  'confession_category_links',
  {
    confessionId: text('confession_id')
      .notNull()
      .references(() => confessions.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => confessionCategories.id, { onDelete: 'restrict' })
  },
  (table) => [
    primaryKey({ columns: [table.confessionId, table.categoryId] }),
    index('confession_category_links_category_idx').on(table.categoryId)
  ]
);

export type ClassificationStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'skipped' | 'manual';
export const confessionClassificationTasks = pgTable(
  'confession_classification_tasks',
  {
    confessionId: text('confession_id')
      .primaryKey()
      .references(() => confessions.id, { onDelete: 'cascade' }),
    version: integer('version').default(1).notNull(),
    status: text('status').$type<ClassificationStatus>().default('pending').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    model: text('model'),
    probabilities: jsonb('probabilities').$type<Record<string, number>>(),
    error: text('error'),
    dispatchedAt: timestamp('dispatched_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    completedAt: timestamp('completed_at')
  },
  (table) => [index('confession_classification_tasks_status_idx').on(table.status, table.updatedAt)]
);

export const confessionCategoryLinksRelations = relations(confessionCategoryLinks, ({ one }) => ({
  confession: one(confessions, { fields: [confessionCategoryLinks.confessionId], references: [confessions.id] }),
  category: one(confessionCategories, {
    fields: [confessionCategoryLinks.categoryId],
    references: [confessionCategories.id]
  })
}));
export const confessionCategoriesRelations = relations(confessionCategories, ({ many }) => ({
  confessionLinks: many(confessionCategoryLinks)
}));
