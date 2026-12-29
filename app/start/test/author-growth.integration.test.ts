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
  test('只比较可公开阅读的文章，旧稿无发布时间时以站点午夜为界',async()=>{
    const marker='edge-'+uuid();
    // At 16:05 UTC it is already January 2 in Shanghai. The prior day is closed.
    const now=Date.parse('2031-01-01T16:05:00Z')/1000;
    const cutoff=Date.parse('2031-01-01T16:00:00Z')/1000;
    const filter={days:'7',sort:'gain',segment:'all'} as const;
    const rollback=new Error('done');
    try {
      await sql.begin(async tx=>{
        await tx.unsafe(`insert into ${table('posts')}(title,slug,author_id,type,status,deleted_at,password,meta,published_at,created_at)
          select $1||i::text,$1||i::text,$2,case when i=8 then 'page' else 'post' end,
            case when i=7 then 'draft' else 'publish' end,case when i=6 then 1 else 0 end,case when i=5 then 'lock' else '' end,
            case when i=4 then '{"visibility":"private"}'::jsonb else '{}'::jsonb end,
            case when i=1 then '2031-01-01 23:59:59'::timestamp when i=3 then '2031-01-02 00:00:00'::timestamp else null end,
            $3::int + case when i=2 then 0 else -1 end from generate_series(0,8) i`,[marker,me.userId,cutoff]);
        const report=await growthReport(filter,tx,now,'Asia/Shanghai');
        expect(report.current.end).toBe('2031-01-01');
        expect(report.rows.filter(r=>r.title.startsWith(marker)).map(r=>r.title.slice(marker.length)).sort()).toEqual(['0','1']);
        // UTC has not finished January 1 yet. Both rows are now outside the report.
        const utc=await growthReport(filter,tx,now,'UTC');
        expect(utc.current.end).toBe('2030-12-31');
        expect(utc.rows.some(r=>r.title.startsWith(marker))).toBeFalse();
        throw rollback;
      });
    } catch(e) {if(e!==rollback)throw e;}
  });
  test('20 个统计问题逐项对照固定日账，跨闰日、追问来源与采集缺口',async()=>{
    const zone='Asia/Shanghai';
    const now=Date.parse('2032-03-04T12:03:00Z')/1000;
    const marker=uuid();
    const rollback=new Error('fixture complete');
    try {
      await sql.begin(async tx=>{
        // Explicit calendar dates and hand-checked counts, independent of the production range helpers.
        await tx.unsafe(`insert into ${table('author_metric_days')}(day,zone,first_minute,last_minute,samples)
          select day,$1,extract(epoch from (day::timestamp at time zone $1))/60,
            extract(epoch from ((day+1)::timestamp at time zone $1))/60-1,1440
          from (select '2032-01-04'::date+i as day from generate_series(0,59) i) d`,[zone]);
        await tx.unsafe(`with articles as (
            insert into ${table('posts')}(title,slug,author_id,type,status,published_at)
            select $1||i::text,$1||i::text,$2,'post','publish','2031-12-01' from generate_series(1,5) i
            returning id,title
          ), ledger(n,counts) as (values
            (1,array[100,22,80,10,22,20,150,22]),
            (2,array[4,6,1,3,0,9,15,3]),
            (3,array[0,0,0,0,0,0,7,1]),
            (4,array[100,100,0,80,20,0,0,0])
          )
          insert into ${table('stats_post_daily')}(post_id,date,views)
          select a.id,unnest(array['2032-01-04','2032-02-02','2032-02-03','2032-02-19',
            '2032-02-25','2032-02-26','2032-02-29','2032-03-03']::date[]),unnest(l.counts)
          from articles a join ledger l on a.title=$1||l.n::text`,[marker,me.userId]);
        const report=async(days:'30'|'7',sort:'gain'|'rate',segment:'all'|'blogs'='all')=>
          articleGrowth.parse(await growthReport({days,sort,segment},tx,now,zone));
        const month=await report('30','gain');
        const rate=await report('30','rate');
        const week=await report('7','gain');
        const weeklyRate=await report('7','rate');
        const blogs=await report('7','rate','blogs');
        const order=(r:typeof month)=>r.rows.filter(p=>p.title.startsWith(marker)).map(p=>Number(p.title.slice(marker.length)));
        const row=(r:typeof month,i:number)=>r.rows.find(p=>p.title===marker+i)!;
        function counts(r:typeof month,i:number){
          const {previous,current,delta,percent,state}=row(r,i);
          return [previous,current,delta,percent===null?null:Number(percent.toFixed(1)),state];
        }
        await tx.unsafe(`update ${table('author_metric_days')} set samples=1439 where zone=$1 and day='2032-02-29'`,[zone]);
        const missing=await report('7','rate');
        await tx.unsafe(`update ${table('author_metric_days')} set failed=true where zone=$1 and day='2032-02-23'`,[zone]);
        const both=await report('7','gain');
        const checks:[string,unknown,unknown][]=[
          ['前 30 天起止日',[month.previous.start,month.previous.end],['2032-01-04','2032-02-02']],
          ['最近 30 个完整日',[month.current.start,month.current.end],['2032-02-03','2032-03-03']],
          ['站点时区与完整天数',[month.zone,month.previous.covered,month.current.covered],[zone,30,30]],
          ['按净增比较',order(month),[1,2,3,5,4]],
          ['改按增长率，零基数置后',order(rate),[2,1,4,3,5]],
          ['第一篇两期变化',counts(month,1),[122,304,182,149.2,'comparable']],
          ['增速最快的文章',counts(rate,2),[10,31,21,210,'comparable']],
          ['前期为零、本期新增',counts(month,3),[0,8,8,null,'new']],
          ['访问量下降一半',counts(month,4),[200,100,-100,-50,'comparable']],
          ['全程采集、两期无访问记录',counts(month,5),[0,0,0,null,'empty']],
          ['改问最近七天，包含闰日',[week.current.start,week.current.end],['2032-02-26','2032-03-03']],
          ['前一周不重叠',[week.previous.start,week.previous.end],['2032-02-19','2032-02-25']],
          ['七天按净增比较',order(week),[1,2,3,5,4]],
          ['七天改按增速',order(weeklyRate),[2,1,4,3,5]],
          ['周新增最多的文章',counts(week,1),[32,192,160,500,'comparable']],
          ['有基数的文章跌至零',counts(week,4),[100,0,-100,-100,'comparable']],
          ['追问独立博客保留周期和指标',[blogs.current,blogs.previous,blogs.query.sort,blogs.metric],[week.current,week.previous,'rate','views']],
          ['来源不归因到文章',[blogs.reason,blogs.rows],['no_article_attribution',[]]],
          ['本期少一分钟',[missing.current.covered,...counts(missing,1)],[6,32,null,null,null,'insufficient']],
          ['两期都缺，不能排名',[both.reason,both.previous.covered,...counts(both,1)],['missing_coverage',6,null,null,null,null,'insufficient']],
        ];
        expect(checks).toHaveLength(20);
        for(const [question,answer,expected] of checks)expect({question,answer}).toEqual({question,answer:expected});
        throw rollback;
      });
    } catch(e) {if(e!==rollback)throw e;}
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
