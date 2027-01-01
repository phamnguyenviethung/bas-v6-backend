import { sql } from 'drizzle-orm';
import { t } from 'elysia';
import db from '@/lib/db/orm';
import { categoryStyleSchema } from '../confession-categories/category.schema';

const outcomes = { published: t.Number(), hidden: t.Number(), rejected: t.Number() };
export const moderationAnalyticsSchema = t.Object({
  generatedAt: t.String(),
  period: t.Object({ days: t.Number(), startDate: t.String(), endDate: t.String() }),
  snapshot: t.Object({
    total: t.Number(),
    pending: t.Number(),
    ...outcomes,
    overdue: t.Number()
  }),
  totals: t.Object({ submitted: t.Number(), processed: t.Number(), withMedia: t.Number() }),
  pendingAge: t.Array(t.Object({ bucket: t.String(), count: t.Number() })),
  personal: t.Object({ processed: t.Number(), ...outcomes }),
  daily: t.Array(
    t.Object({
      date: t.String(),
      submitted: t.Number(),
      processed: t.Number(),
      mine: t.Number(),
      ...outcomes
    })
  ),
  hourlySubmissions: t.Array(t.Object({ hour: t.Number(), count: t.Number() })),
  categories: t.Object({
    periodUncategorized: t.Number(),
    totalUncategorized: t.Number(),
    items: t.Array(
      t.Object({
        id: t.String(),
        name: t.String(),
        isActive: t.Boolean(),
        icon: t.Nullable(t.String()),
        color: t.Nullable(t.String()),
        style: t.Nullable(categoryStyleSchema),
        periodCount: t.Number(),
        totalCount: t.Number()
      })
    )
  })
});
export type ModerationAnalytics = typeof moderationAnalyticsSchema.static;
export type AnalyticsPeriod = 1 | 7 | 15 | 30 | 90;

/** One statement gives every panel the same snapshot. DB timestamps are stored as UTC without a zone. */
export function moderationAnalyticsQuery(userId: string, days: AnalyticsPeriod, now = new Date()) {
  const unit = days === 1 ? 'hour' : 'day';
  const step = days === 1 ? '1 hour' : '1 day';
  return sql`
    with clock as (
      select ${now.toISOString()}::timestamptz at time zone 'UTC' as instant,
        (${now.toISOString()}::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date as today
    ), bounds as (
      select *, case when ${days}::int = 1 then instant - interval '24 hours'
        else ((today - (${days}::int - 1))::timestamp at time zone 'Asia/Ho_Chi_Minh') at time zone 'UTC' end as starts
      from clock
    ), period_confessions as (
      select c.id, c.created_at, c.media_count
      from confessions c, bounds b
      where c.created_at >= b.starts and c.created_at <= b.instant
    ), all_confessions as (
      select c.id, c.created_at
      from confessions c, bounds b
      where c.created_at <= b.instant
    ), first_decisions as (
      select distinct on (h.confession_id) h.confession_id, h.created_at, h.changed_by, h.to_status
      from confession_status_history h, bounds b
      where h.from_status = 'pending' and h.to_status in ('published', 'hidden', 'rejected')
        and h.created_at <= b.instant
      order by h.confession_id, h.created_at, h.id
    ), decisions as (
      select d.*, date_trunc(${unit}, d.created_at at time zone 'UTC' at time zone 'Asia/Ho_Chi_Minh') as day
      from first_decisions d, bounds b where d.created_at >= b.starts
    ), submissions as (
      select date_trunc(${unit}, c.created_at at time zone 'UTC' at time zone 'Asia/Ho_Chi_Minh') as day, count(*)::int as amount
      from period_confessions c group by 1
    ), hourly_raw as (
      select extract(hour from (c.created_at at time zone 'UTC' at time zone 'Asia/Ho_Chi_Minh'))::int as hour,
        count(*)::int as amount
      from period_confessions c group by 1
    ), hourly_submissions as (
      select h.hour, coalesce(hr.amount, 0)::int as count
      from generate_series(0, 23) as h(hour)
      left join hourly_raw hr on hr.hour = h.hour
    ), cat_period as (
      select l.category_id, count(*)::int as amount
      from confession_category_links l
      join period_confessions c on c.id = l.confession_id
      group by 1
    ), cat_total as (
      select l.category_id, count(*)::int as amount
      from confession_category_links l
      join all_confessions c on c.id = l.confession_id
      group by 1
    ), category_items as (
      select cat.id, cat.name, cat.is_active, cat.icon, cat.color, cat.style,
        coalesce(cp.amount, 0)::int as period_count,
        coalesce(ct.amount, 0)::int as total_count
      from confession_categories cat
      left join cat_period cp on cp.category_id = cat.id
      left join cat_total ct on ct.category_id = cat.id
      where cat.is_active = true or coalesce(ct.amount, 0) > 0
    ), decision_days as (
      select day, count(*)::int as processed,
        count(*) filter (where changed_by = ${userId})::int as mine,
        count(*) filter (where changed_by = ${userId} and to_status = 'published')::int as published,
        count(*) filter (where changed_by = ${userId} and to_status = 'hidden')::int as hidden,
        count(*) filter (where changed_by = ${userId} and to_status = 'rejected')::int as rejected
      from decisions group by day
    ), daily as (
      select case when ${days}::int = 1 then to_char(series.day, 'YYYY-MM-DD"T"HH24:MI:SS') || '+07:00'
        else series.day::date::text end as date, coalesce(s.amount, 0) as submitted,
        coalesce(d.processed, 0) as processed, coalesce(d.mine, 0) as mine,
        coalesce(d.published, 0) as published, coalesce(d.hidden, 0) as hidden, coalesce(d.rejected, 0) as rejected
      from bounds b cross join lateral generate_series(
        date_trunc(${unit}, b.starts at time zone 'UTC' at time zone 'Asia/Ho_Chi_Minh'),
        date_trunc(${unit}, b.instant at time zone 'UTC' at time zone 'Asia/Ho_Chi_Minh'), ${step}::interval) series(day)
      left join submissions s on s.day = series.day left join decision_days d on d.day = series.day
    ), snapshot as (
      select count(*)::int as total,
        count(*) filter (where c.status = 'pending')::int as pending,
        count(*) filter (where c.status = 'published')::int as published,
        count(*) filter (where c.status = 'hidden')::int as hidden,
        count(*) filter (where c.status = 'rejected')::int as rejected,
        count(*) filter (where c.status = 'pending' and c.created_at < b.instant - interval '24 hours')::int as overdue
      from confessions c cross join bounds b where c.created_at <= b.instant
    ), ages as (
      select case when c.created_at > b.instant - interval '6 hours' then 'under6h'
        when c.created_at >= b.instant - interval '24 hours' then '6to24h'
        when c.created_at >= b.instant - interval '3 days' then '1to3d' else 'over3d' end as bucket,
        count(*)::int as amount
      from confessions c cross join bounds b where c.status = 'pending' and c.created_at <= b.instant group by 1
    )
    select json_build_object(
      'generatedAt', ${now.toISOString()}::text,
      'period', (select json_build_object('days', ${days}::int, 'startDate', (starts at time zone 'UTC' at time zone 'Asia/Ho_Chi_Minh')::date::text, 'endDate', today::text) from bounds),
      'snapshot', (select row_to_json(s) from snapshot s),
      'totals', (
        select json_build_object(
          'submitted', coalesce(sum(submitted)::int, 0),
          'processed', coalesce(sum(processed)::int, 0),
          'withMedia', (select count(*)::int from period_confessions where media_count > 0)
        ) from daily
      ),
      'personal', (select json_build_object('processed', coalesce(sum(mine)::int, 0), 'published', coalesce(sum(published)::int, 0),
        'hidden', coalesce(sum(hidden)::int, 0), 'rejected', coalesce(sum(rejected)::int, 0)) from daily),
      'pendingAge', (select json_agg(json_build_object('bucket', k.bucket, 'count', coalesce(a.amount, 0)) order by k.position)
        from (values ('under6h', 1), ('6to24h', 2), ('1to3d', 3), ('over3d', 4)) k(bucket, position)
        left join ages a on a.bucket = k.bucket),
      'daily', (select json_agg(row_to_json(d) order by d.date) from daily d),
      'hourlySubmissions', (select json_agg(json_build_object('hour', h.hour, 'count', h.count) order by h.hour) from hourly_submissions h),
      'categories', json_build_object(
        'periodUncategorized', (
          select count(*)::int from period_confessions c
          where not exists (select 1 from confession_category_links l where l.confession_id = c.id)
        ),
        'totalUncategorized', (
          select count(*)::int from all_confessions c
          where not exists (select 1 from confession_category_links l where l.confession_id = c.id)
        ),
        'items', coalesce((
          select json_agg(
            json_build_object(
              'id', ci.id,
              'name', ci.name,
              'isActive', ci.is_active,
              'icon', ci.icon,
              'color', ci.color,
              'style', ci.style,
              'periodCount', ci.period_count,
              'totalCount', ci.total_count
            ) order by ci.period_count desc, ci.total_count desc, ci.name asc
          ) from category_items ci
        ), '[]'::json)
      )
    ) as analytics
  `;
}

export async function getModerationAnalytics(userId: string, days: AnalyticsPeriod) {
  const result = await db.execute<{ analytics: ModerationAnalytics }>(moderationAnalyticsQuery(userId, days));
  return result.rows[0]!.analytics;
}
