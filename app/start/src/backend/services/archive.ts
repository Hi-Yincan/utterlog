import { table } from '../config';
import { many, one } from '../db/helpers';
import { optionValue } from '../db/options';
import { siteTotalViews } from './analytics';
import { siteTimeZone } from './options';
import { siteAgeDays } from './site-age';

/** The dashboard only needs totals. The archive page also needs the two date series. */
export async function publishingTotals(zone?: string) {
  const [posts, comments, totalViews, since, timeZone] = await Promise.all([
    one<{ count: string; words: string; first_at: string }>(
      // The aggregate and the date series intentionally exclude guestbook threads and pages.
      `select count(*)::text as count,
              coalesce(sum(word_count), 0)::text as words,
              coalesce(min(extract(epoch from coalesce(published_at, to_timestamp(created_at)))::bigint), 0)::text as first_at
       from ${table('posts')} where status = 'publish' and type = 'post'`,
    ).catch(() => null),
    one<{ count: string }>(
      `select count(*)::text as count from ${table('comments')} where status = 'approved'`,
    ).catch(() => null),
    siteTotalViews(),
    optionValue('site_since', ''),
    zone ?? siteTimeZone(),
  ]);
  return {
    post_count: Number(posts?.count || 0),
    comment_count: Number(comments?.count || 0),
    word_count: Number(posts?.words || 0),
    days: siteAgeDays({ since, firstPostAt: Number(posts?.first_at || 0), timeZone }),
    total_views: totalViews,
  };
}

export async function archiveStatsPayload() {
  const [totals, heatmap, archives] = await Promise.all([
    publishingTotals(),
    many<{ date: string; count: number }>(
      `select to_char(coalesce(published_at, to_timestamp(created_at)), 'YYYY-MM-DD') as date,
              count(*)::int as count
       from ${table('posts')}
       where status = 'publish' and type = 'post'
         and coalesce(published_at, to_timestamp(created_at)) >= now() - interval '1 year'
       group by date
       order by date asc`,
    ).catch(() => []),
    many<{ year: number; month: number; count: number }>(
      `select extract(year from coalesce(published_at, to_timestamp(created_at)))::int as year,
              extract(month from coalesce(published_at, to_timestamp(created_at)))::int as month,
              count(*)::int as count
       from ${table('posts')}
       where status = 'publish' and type = 'post'
       group by year, month
       order by year desc, month desc`,
    ).catch(() => []),
  ]);
  return { ...totals, heatmap, archives };
}
