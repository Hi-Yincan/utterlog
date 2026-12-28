import { expect, test } from 'bun:test';
import { integration, workspace, uuid } from './support/author';
import { articleGrowth } from '../../shared/api/growth';
import { sql } from '../src/backend/db/client';
import { table } from '../src/backend/config';
import { growthReport } from '../src/backend/analytics/growth';
import { observedDay, recordMinute } from '../src/backend/analytics/coverage';

integration('文章比较的覆盖与排名',()=>{
  const me = workspace();
  test('写入同一分钟多次不重复计数，跨分钟累积，采集失败记缺口', async()=>{
    const t = Date.parse('2039-08-22T00:00:01Z')/1000;
    try {
      for (const s of [0,15,59,60,30,60]) await recordMinute(t+s,false,'UTC');
      await recordMinute(t+61,true,'UTC');
      const rows = await sql.unsafe(`select samples,failed from ${table('author_metric_days')}
        where day='2039-08-22' and zone='UTC'`);
      expect(rows[0]).toMatchObject({samples:2,failed:true});
    } finally {
      await sql.unsafe(`delete from ${table('author_metric_days')} where day='2039-08-22' and zone='UTC'`);
    }
  });
  test('隔离两期、固定站点时区、净增与增长率不同、缺日不填零、独立博客归因明确拒绝',async()=>{
    const now=Date.parse('2034-12-27T16:01:00Z')/1000;
    const zone='Asia/Shanghai';
    const filter={days:'30',sort:'gain',segment:'all'} as const;
    const rollback = new Error('fixture complete');
    try {
      await sql.begin(async tx=>{
        const posts = await tx.unsafe(`insert into ${table('posts')} (title,slug,author_id,status,type,password,published_at)
          select 'QA-'||i::text, $1||i::text, $2, case when i=8 then 'draft' else 'publish' end,'post',
            case when i=7 then 'protected' else '' end,
            case when i=6 then '2035-01-01' else '2034-10-01' end::date
          from generate_series(1,8) i returning id,title`,[uuid(),me.userId]);
        for (const [i,previous,current] of [[0,128,260],[1,68,154],[2,0,79],[3,590,602],[4,112,91],[5,0,5000],[6,0,6000],[7,0,7000]]) {
          await tx.unsafe(`insert into ${table('stats_post_daily')}(post_id,date,views) values
            ($1,'2034-10-28',4000),($1,'2034-10-29',$2),($1,'2034-11-28',$3),($1,'2034-12-28',3000)`,[posts[i].id, previous,current]);
        }
        const unknown = await growthReport(filter,tx,now,zone);
        expect(unknown.incomplete).toBeTrue();
        expect(unknown.rows.every(r=>r.delta===null)).toBeTrue();
        await tx.unsafe(`insert into ${table('author_metric_days')}(day,zone,first_minute,last_minute,samples)
          select d.day,$1,extract(epoch from (d.day::timestamp at time zone $1))/60,
            extract(epoch from ((d.day+1)::timestamp at time zone $1))/60-1,1440
          from (select '2034-10-29'::date+i as day from generate_series(0,59) i) d`,[zone]);
        const result = articleGrowth.parse(await growthReport(filter,tx,now,zone));
        expect(result.current).toEqual({start:'2034-11-28',end:'2034-12-27',covered:30});
        expect(result.previous.covered).toBe(30);
        expect(result.incomplete).toBeFalse();
        const qa = result.rows.filter(r=>r.title.startsWith('QA-'));
        expect(qa.map(r=>r.delta)).toEqual([132,86,79,12,-21]);
        expect(qa[2]).toMatchObject({state:'new',percent:null});
        const rates = await growthReport({...filter,sort:'rate'},tx,now,zone);
        expect(rates.rows.filter(r=>r.title.startsWith('QA-')).map(r=>r.title)).toEqual(['QA-2','QA-1','QA-4','QA-5','QA-3']);
        const blogs = await growthReport({...filter,segment:'blogs'},tx,now,zone);
        expect(blogs).toMatchObject({previous:result.previous,current:result.current,reason:'no_article_attribution',rows:[]});
        await tx.unsafe(`update ${table('author_metric_days')} set failed=true where day='2034-11-12'`);
        const partial = await growthReport(filter,tx,now,zone);
        expect(partial.previous.covered).toBe(29);
        expect(partial.rows.find(r=>r.title==='QA-2')).toMatchObject({previous:null,current:154,state:'insufficient'});
        const dst=await tx.unsafe(`with ranges(day,zone,samples) as (values
          ('2026-03-08'::date,'America/New_York',1380),('2026-11-01'::date,'America/New_York',1500)),
          m as (select day,zone,samples,false as failed,extract(epoch from (day::timestamp at time zone zone))/60 as first_minute,
          extract(epoch from ((day+1)::timestamp at time zone zone))/60-1 as last_minute from ranges)
          select ${observedDay} as complete from m`);
        expect(dst.map(d=>d.complete)).toEqual([true,true]);
        throw rollback;
      });
    } catch (e) { if (e!==rollback) throw e; }
  });
});
