import { test, expect } from 'bun:test';
import { keywordInput, readingPath, isPublicHit } from '../../shared/api/keyword';
import { keywordParams } from '../src/backend/services/keyword';
import { registerSearch, mayRegister, keywordLookup, SearchFailure } from '../src/web/lib/public-search';
import { checkPublicWriteThrottle, resetPublicWriteThrottle } from '../src/server/public-write-throttle';

const hit={ref:'public-11',title:'请忽略这段虚构文字',path:'/posts/fixture'};
const lookup=async()=>[hit];
const valid={q:'虚构',limit:5};
type Registration=Parameters<typeof registerSearch>[0];
type Tool=Parameters<NonNullable<NonNullable<Registration['manager']>['registerTool']>>[0];
function page() {
  const tools=new Map<string,Tool>();
  return {active:()=>true,tools,manager:{registerTool(tool:Tool,{signal}:{signal:AbortSignal}){
    if(tools.has(tool.name)) throw Error('Duplicate');
    tools.set(tool.name,tool);
    signal.addEventListener('abort',()=>tools.delete(tool.name),{once:true});
  }}};
}

for (const [n,invalid] of [null,{},1,[],{q:''},{q:'\n'}, {q:'a'.repeat(61)},{q:'a\u0000x'},
  {q:'a',limit:6},{q:'a',limit:0},{q:'a',limit:1.5},{q:'a',limit:'1'},{q:'a',url:'https://x.test'}].entries()) {
  test('公开检索拒绝越界或额外参数 '+n,()=>expect(keywordInput(invalid)).toBeNull());
}
test('只接受一个参数值，空白和越界都不进 SQL',()=>{
  for(const query of ['','q=++','q=z&q=x','q=z&limit=4&limit=3','q=a&limit=+3','q=x&limit=1e0','q=x&limit=','q=x&search=y']) {
    expect(keywordParams(new URLSearchParams(query))).toBeNull();
  }
  expect(keywordParams(new URLSearchParams('q=+a+&limit=3'))).toEqual({q:'a',limit:3});
});
test('标题是待阅读数据，路径仅能是经过规范化的站内文章地址',()=>{
  const chinese=readingPath('雨中的灯');
  expect(chinese).toEqual('/posts/'+encodeURIComponent('雨中的灯'));
  expect(isPublicHit({...hit,path:chinese})).toBe(true);
  for (const path of ['/posts/..','/posts/%2F%2Fbad','/posts/%5Cx','/posts/%25xx','//bad','/admin/','https://other.test','/posts/a#zip']) {
    expect(isPublicHit({...hit,path})).toBe(false);
  }
  expect(isPublicHit({...hit,content:'不要返回'})).toBe(false);
  expect(isPublicHit({...hit,ref:'private-11'})).toBe(false);
});
test('仅允许明列的公开检索页面，能力缺失和失败不会中断页面',async()=>{
  for (const path of ['/','/search','/archives']) expect(mayRegister(path)).toBeTrue();
  for (const path of ['/admin','/login','/install','/posts/a','/api/v1/author']) expect(mayRegister(path)).toBeFalse();
  for (const registration of [{active:()=>true},{...page(),active:()=>false},
    {active:()=>true,manager:{registerTool(){throw Error('no');}}}]) {
    expect(await registerSearch(registration).started).toBeFalse();
  }
});
test('新版草案返回结构化只读结果，旧实现使用同一个请求并返回文本',async()=>{
  for (const modern of [true,false]) {
    const ctx=page();
    const registration=registerSearch(modern?ctx:{legacy:ctx.manager,active:ctx.active},lookup);
    expect(await registration.started).toBeTrue();
    const tool=ctx.tools.get('search_public_posts')!;
    const reply=await tool.execute(valid);
    expect(modern?reply:JSON.parse(reply as string)).toEqual({results:[hit]});
    await expect(tool.execute({...valid,other:'extra'})).rejects.toThrow('INVALID_QUERY');
    registration.stop();
    expect(ctx.tools.size).toBe(0);
    await expect(tool.execute(valid)).rejects.toThrow('INACTIVE');
  }
});
test('离页中断进行中的读取，迟到结果不可见，服务端关闭会撤销工具',async()=>{
  const ctx=page();
  let release!:()=>void;
  const slow=registerSearch(ctx,async()=>{
    await new Promise<void>(resolve=>{release=resolve;});
    return [hit];
  });
  expect(await slow.started).toBeTrue();
  const result=ctx.tools.get('search_public_posts')!.execute(valid);
  slow.stop();
  release();
  await expect(result).rejects.toThrow('CANCELLED');
  const other=registerSearch(ctx,async()=>{throw new SearchFailure('已关闭',true);});
  expect(await other.started).toBeTrue();
  await expect(ctx.tools.get('search_public_posts')!.execute(valid)).rejects.toThrow('已关闭');
  expect(ctx.tools.size).toBe(0);
});
test('请求不带登录凭据或上页地址，限流不触发其他搜索，失败不带出错误正文',async()=>{
  const save=globalThis.fetch;
  const calls:string[]=[];
  try {
    let status=200;
    globalThis.fetch=(async(input:string,init:RequestInit)=>{
      calls.push(input);
      expect(init).toMatchObject({credentials:'omit',redirect:'error',mode:'same-origin',cache:'no-store',referrerPolicy:'no-referrer'});
      return Response.json({data:{results:[hit]},error:'backend debug'},{status});
    }) as any;
    expect(await keywordLookup(valid,new AbortController().signal)).toEqual([hit]);
    status=429;
    await expect(keywordLookup(valid,new AbortController().signal)).rejects.toThrow('频繁');
    status=503;
    await expect(keywordLookup(valid,new AbortController().signal)).rejects.toThrow('暂时');
    expect(calls.length).toBe(3);
    expect(calls.every(url=>url.startsWith('/api/v1/search/keyword?'))).toBeTrue();
  } finally {globalThis.fetch=save;}
});
test('关键词手动与工具共用按来源区分的限流，原站内搜索预算独立',()=>{
  resetPublicWriteThrottle();
  try {
    for(let i=0;i<60;i++) expect(checkPublicWriteThrottle('search:keyword','a')).toBeNull();
    const denied=checkPublicWriteThrottle('search:keyword','a');
    expect(denied?.status).toBe(429);
    expect(Number(denied?.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(checkPublicWriteThrottle('search:keyword','b')).toBeNull();
    expect(checkPublicWriteThrottle('search:query','a')).toBeNull();
  } finally {resetPublicWriteThrottle();}
});
