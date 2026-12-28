import { expect, test } from 'bun:test';
import { workspace, integration, uuid } from './support/author';
import { table } from '../src/backend/config';
import { sql } from '../src/backend/db/client';
import { lookupPublic } from '../src/backend/services/keyword';
import { getPostBySlug, listPosts, listPostEpisodes } from '../src/backend/public-read';
import { searchKeyword } from '../src/server/keyword';
import { searchPosts } from '../src/backend/services/search';
import { resetPublicWriteThrottle } from '../src/server/public-write-throttle';

integration('公开关键词真实数据与原文权限',()=>{
  const author=workspace();
  const marker=uuid().replaceAll('-','').slice(0,12);
  test('30 组正反例在搜索和原文一致，用户身份不改变结果，撤回旧链接即时失效',async()=>{
    const previous=process.env.PUBLIC_WEBMCP;
    resetPublicWriteThrottle();
    const request=(q:string)=>new Request('https://example.test/api/v1/search/keyword?q='+encodeURIComponent(q),{
      headers:{authorization:'Bearer '+author.a,cookie:'session=should-be-ignored'},
    });
    try {
      process.env.PUBLIC_WEBMCP='0';
      expect((await searchKeyword(request(marker))).status).toBe(404);
      process.env.PUBLIC_WEBMCP='1';
      expect((await searchKeyword(request('  '))).status).toBe(400);
      await sql.unsafe(`insert into ${table('posts')}(title,slug,content,author_id,type,status,password,published_at,created_at,deleted_at,meta)
        select case when i%2=0 then term else '虚构' end||' 灯塔 '||n::text,term||'-'||n::text,
          case when i%2=1 then term else '海风' end||' 正文不能出现在检索响应', $2,
          case when n=8 then 'page' else 'post' end,
          case when n=1 then 'draft' when n=2 then 'private' when n=3 then 'trash' else 'publish' end,
          case when n=4 then 'locked' else '' end,
          case when n=6 then '2099-01-01'::timestamp when n=9 then null else '2000-01-01'::timestamp end,
          case when n=9 then 2000000000 else 946684800 end,
          case when n=5 then 81290 else 0 end,
          case when n=7 then '{"visibility":"private"}'::jsonb else '{}'::jsonb end
        from (select $1::text||'qa'||lpad(i::text,2,'0') as term,i from generate_series(1,30) i) q
        cross join generate_series(0,9) n`,[marker,author.userId]);
      for (let i=1;i<=30;i++) {
        const q=marker+'qa'+String(i).padStart(2,'0');
        const result=await searchKeyword(request(i%3===1?q.toUpperCase():q));
        expect(result.status).toBe(200);
        expect(result.headers.get('cache-control')).toBe('no-store');
        const hits=(await result.json()).data.results;
        expect(hits.length).toBe(1);
        const slug=q+'-0';
        expect(hits[0].path).toBe('/posts/'+slug);
        expect(Object.keys(hits[0]).sort()).toEqual(['path','ref','title']);
        const article=await getPostBySlug(slug);
        expect(hits[0]).toEqual({title:article?.title,path:'/posts/'+slug,ref:'public-'+article?.id});
        expect(await getPostBySlug(q+'-'+(i%7+1))).toBeNull();
        if(i===1) {
          const manual=await listPosts({search:q});
          expect(manual.data.map(r=>r.slug)).toEqual([slug]);
          const legacy=await searchPosts(q);
          expect(legacy.results.map((row:any)=>row.slug)).toEqual([slug]);
          const locked=await getPostBySlug(q+'-4',null,true);
          expect(locked?.slug).toBe(q+'-4');
          expect(await listPostEpisodes(Number(locked?.id))).toBeNull();
        }
        await sql.unsafe(`update ${table('posts')} set status='draft' where slug=$1 and author_id=$2`,[slug,author.userId]);
        expect(await getPostBySlug(slug)).toBeNull();
        expect(await lookupPublic({q})).toEqual([]);
      }
      expect(await lookupPublic({q:marker+'%'})).toEqual([]);
      expect(await lookupPublic({q:marker+'_'})).toEqual([]);
    } finally {
      if(previous===undefined) delete process.env.PUBLIC_WEBMCP;
      else process.env.PUBLIC_WEBMCP=previous;
      resetPublicWriteThrottle();
    }
  },20_000);
});
