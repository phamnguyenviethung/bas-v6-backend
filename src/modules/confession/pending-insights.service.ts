import { sql } from 'drizzle-orm';
import { t } from 'elysia';
import db from '@/lib/db/orm';
import { categoryStyleSchema } from '../confession-categories/category.schema';

export const pendingInsightsSchema = t.Object({
  total: t.Number(),
  overdue: t.Number(),
  withMedia: t.Number(),
  uncategorized: t.Number(),
  oldestAt: t.Nullable(t.String()),
  categories: t.Array(
    t.Object({
      id: t.String(),
      name: t.String(),
      isActive: t.Boolean(),
      icon: t.Nullable(t.String()),
      color: t.Nullable(t.String()),
      style: t.Nullable(categoryStyleSchema),
      count: t.Number()
    })
  )
});
export type PendingInsights = typeof pendingInsightsSchema.static;

/** Pending confessions can carry several categories, so category counts may add up to more than the total. */
export function pendingInsightsQuery(now = new Date()) {
  return sql`
    with clock as (
      select ${now.toISOString()}::timestamptz at time zone 'UTC' as instant
    ), pending as (
      select c.id, c.created_at, c.media_count from confessions c where c.status = 'pending'
    ), per_category as (
      select cat.id, cat.name, cat.is_active, cat.icon, cat.color, cat.style, count(*)::int as amount
      from confession_category_links l
      join pending p on p.id = l.confession_id
      join confession_categories cat on cat.id = l.category_id
      group by cat.id, cat.name, cat.is_active, cat.icon, cat.color, cat.style
    )
    select json_build_object(
      'total', (select count(*)::int from pending),
      'overdue', (select count(*)::int from pending p, clock k where p.created_at < k.instant - interval '24 hours'),
      'withMedia', (select count(*)::int from pending where media_count > 0),
      'uncategorized', (select count(*)::int from pending p
        where not exists (select 1 from confession_category_links l where l.confession_id = p.id)),
      'oldestAt', (select to_char(min(created_at), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') from pending),
      'categories', coalesce((select json_agg(json_build_object(
        'id', id, 'name', name, 'isActive', is_active, 'icon', icon, 'color', color, 'style', style, 'count', amount) order by amount desc, name) from per_category), '[]'::json)
    ) as insights
  `;
}

export async function getPendingInsights() {
  const result = await db.execute<{ insights: PendingInsights }>(pendingInsightsQuery());
  return result.rows[0]!.insights;
}
