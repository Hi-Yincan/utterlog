import { authorOverview, type AuthorOverview } from '../../../../shared/api/inbox';
import { observedDay } from '../analytics/coverage';
import { table } from '../config';
import { sql } from '../db/client';
import { nowUnix } from '../db/helpers';
import { runnerOne, type QueryRunner } from '../db/runner';
import { siteDateString } from '../services/site-age';
import { commentFrom } from './inbox-query';
import { mediaAllowance } from './pictures';
import { libraryRows } from './library';
import type { Actor } from './sessions';
import { linkSettings } from './sources';

const flags=(kind:'post'|'moment')=>`select c.status,w.deferred,coalesce(w.content,'')<>'' as has_draft,n.status as notice
    ${commentFrom(kind)} and (c.status='pending' or w.content<>'' or n.status in ('queued','sending','failed','uncertain'))`;

// One query for site time zone and permalink settings, then one snapshot for all counts.
// The last seven *completed* site dates exclude the partial day and cover DST changes.
export async function overview(actor:Actor,db:QueryRunner=sql,at=nowUnix()):Promise<AuthorOverview>{
  const {zone}=await linkSettings(db);
  const today=siteDateString(new Date(at*1000),zone);
  const row=await runnerOne<Record<string,unknown>>(db,`with ${libraryRows('counts')},
    content_counts as (
      select (select coalesce(sum(size),0)::float8 from ${table('author_pictures')}
          where site=$1 and owner_id=$2) as "mediaBytes",
        count(*) filter(where kind='post')::int as posts,
        count(*) filter(where kind='moment')::int as moments,
        count(*) filter(where working or not live)::int as drafts from combined
    ), inbox as (${flags('post')} union all ${flags('moment')}),
    pending_counts as (
      select count(*) filter(where status='pending')::int as pending,
        count(*) filter(where status='pending' and deferred)::int as deferred,
        count(*) filter(where has_draft)::int as replies,
        count(*) filter(where notice in ('queued','sending','failed','uncertain'))::int as notifications from inbox
    ), days as (select $4::date-i as day from generate_series(1,7) i),
    counts as (select date,sum(visits) as total from ${table('stats_daily')}
      where dimension='_total' and date>=$4::date-7 and date<$4::date group by date),
    series as (
      select jsonb_agg(jsonb_build_object('date',d.day::text,'visits',
        case when ${observedDay} then coalesce(v.total,0) else null end) order by d.day) as days
        from days d left join ${table('author_metric_days')} m on m.day=d.day and m.zone=$3
        left join counts v on v.date=d.day
    ) select * from content_counts cross join pending_counts cross join series`,[actor.site,actor.ownerId,zone,today]);
  return authorOverview.parse({...row,zone,asOf:at,mediaLimit:mediaAllowance()});
}
