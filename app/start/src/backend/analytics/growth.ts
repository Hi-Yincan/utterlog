import { randomUUID } from 'node:crypto';
import { difference, type GrowthQuery, type ArticleGrowth } from '../../../../shared/api/growth';
import { table } from '../config';
import { sql } from '../db/client';
import { nowUnix } from '../db/helpers';
import { runnerOne, type QueryRunner } from '../db/runner';
import { siteTimeZone } from '../services/options';
import { siteDateString } from '../services/site-age';
import { addDays } from './rollup';
import { observedDay } from './coverage';

export function growthPeriods(today: string, days: 7 | 30) {
  return {
    previous: { start:addDays(today,-2*days), end:addDays(today,-days-1) },
    current: { start:addDays(today,-days), end:addDays(today,-1) },
  };
}

export async function growthReport(query: GrowthQuery, db: QueryRunner = sql, now = nowUnix(), zone?: string): Promise<ArticleGrowth> {
  const tz = zone || await siteTimeZone();
  const today = siteDateString(new Date(now*1000),tz);
  const days = query.days === '7' ? 7 : 30;
  const { previous, current } = growthPeriods(today,days);
  const bounds = [previous.start,current.start,today];
  const coverage = await runnerOne<{ prev:number; curr:number; last:string | null }>(db,
    `select count(*) filter (where m.day<$2::date)::int as prev,
            count(*) filter (where m.day>=$2::date)::int as curr,
            (select updated_at from ${table('stats_global')} where id=1) as last
       from ${table('author_metric_days')} m
       where m.zone=$4 and m.day>=$1::date and m.day<$3::date and ${observedDay}`,[...bounds,tz]);
  const prev = coverage?.prev ?? 0;
  const curr = coverage?.curr ?? 0;
  const incomplete = prev !== days || curr !== days;
  const result: ArticleGrowth = {
    dataRef:randomUUID(), version:1, metric:'views', query, zone:tz,
    capturedAt:now, lastEventAt:Number(coverage?.last || 0) || null, expiresAt:now+300,
    openUI:process.env.ADMIN_OPENUI === '1', incomplete,
    previous:{...previous,covered:prev}, current:{...current,covered:curr},
    reason:query.segment === 'blogs' ? 'no_article_attribution' : incomplete ? 'missing_coverage' : null, rows:[],more:false,
  };
  // Referral buckets are site-wide. Never silently substitute them for article-level attribution.
  if (query.segment === 'blogs') return result;
  const order = incomplete ? 'id desc' :
    query.sort === 'rate'
      ? '(current-previous)::numeric/nullif(previous,0) desc nulls last, current desc, id'
      : '(current-previous) desc, current desc, id';
  const rows = await db.unsafe<{ id:number; title:string; previous:string; current:string }[]>(`
    with views as (
      select p.id,p.title,
        coalesce(sum(d.views) filter(where d.date<$2::date),0) as previous,
        coalesce(sum(d.views) filter(where d.date>=$2::date),0) as current
      from ${table('posts')} p left join ${table('stats_post_daily')} d
        on d.post_id=p.id and d.date>=$1::date and d.date<$3::date
      where p.type='post' and p.id>0 and p.status='publish' and coalesce(p.deleted_at,0)=0
        and coalesce(p.password,'')='' and (p.published_at is null or p.published_at<$3::date)
      group by p.id,p.title
    )
    select * from views order by ${order} limit 51`,bounds);
  result.more = rows.length > 50;
  result.rows = rows.slice(0,50).map(row=>{
    const previous = prev === days ? Number(row.previous) : null;
    const current = curr === days ? Number(row.current) : null;
    return { id:row.id,title:row.title,previous,current,...difference(previous,current) };
  });
  return result;
}
