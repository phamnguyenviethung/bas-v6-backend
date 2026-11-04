import { sql } from 'drizzle-orm';
import { t } from 'elysia';
import db from '@/lib/db/orm';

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
  totals: t.Object({ submitted: t.Number(), processed: t.Number() }),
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
  )
});
export type ModerationAnalytics = typeof moderationAnalyticsSchema.static;
export type AnalyticsPeriod = 1 | 7 | 15 | 30;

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
      from confessions c, bounds b where c.created_at >= b.starts and c.created_at <= b.instant group by 1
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
      'totals', (select json_build_object('submitted', sum(submitted)::int, 'processed', sum(processed)::int) from daily),
      'personal', (select json_build_object('processed', sum(mine)::int, 'published', sum(published)::int,
        'hidden', sum(hidden)::int, 'rejected', sum(rejected)::int) from daily),
      'pendingAge', (select json_agg(json_build_object('bucket', k.bucket, 'count', coalesce(a.amount, 0)) order by k.position)
        from (values ('under6h', 1), ('6to24h', 2), ('1to3d', 3), ('over3d', 4)) k(bucket, position)
        left join ages a on a.bucket = k.bucket),
      'daily', (select json_agg(row_to_json(d) order by d.date) from daily d)
    ) as analytics
  `;
}

export async function getModerationAnalytics(userId: string, days: AnalyticsPeriod) {
  const result = await db.execute<{ analytics: ModerationAnalytics }>(moderationAnalyticsQuery(userId, days));
  return result.rows[0]!.analytics;
}
