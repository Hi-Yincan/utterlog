import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from '../src/backend/config';
import { authorEntry, authorHeaders } from '../src/backend/author/entry';

test('作者页安全头不开放第三方脚本、访客插件、嵌入、权限或外部连接',()=>{
  const response=authorHeaders(new Response('',{headers:{
    'access-control-allow-origin':'*','access-control-allow-credentials':'true','cache-control':'public',
  }}),new URL('https://reader.test'),true);
  const headers=response.headers;
  const csp=headers.get('content-security-policy')!;
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("connect-src 'self'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("img-src 'self' blob: https://reader.test/uploads/");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain('unsafe-');
  expect(headers.has('access-control-allow-origin')).toBeFalse();
  expect(headers.has('access-control-allow-credentials')).toBeFalse();
  expect(headers.get('cache-control')).toContain('no-store');
  expect(headers.get('cache-control')).toContain('no-transform');
  expect(headers.get('cache-control')).not.toContain('public');
  expect(headers.get('referrer-policy')).toBe('no-referrer');
  expect(headers.get('cross-origin-resource-policy')).toBe('same-origin');
});

test('受控源只服务作者路由。主题、管理台、媒体、跨站跳转和意外 SSR 都不能穿透',async()=>{
  const initial=process.env.AUTHOR_WORKSPACE;
  try{
    process.env.AUTHOR_WORKSPACE='1';
    const request=(path:string)=>new Request('https://author.test'+path);
    let attempts=0;
    const fetchPage=async()=>{attempts++;return new Response('public');};
    for(const path of ['/admin','/api/v1/posts','/api/v1/author//devices','/uploads/a.html','/assets/blah.js','/worker.js','/current-assets.txt','/assets/mock-abcdef.js.map']){
      expect((await authorEntry(request(path),fetchPage)).status).toBe(404);
    }
    expect(attempts).toBe(0);
    const route=request('/api/v1/author/devices');
    for(const invalid of [new Response('html',{headers:{'content-type':'text/html'}}),
      new Response('js',{headers:{'content-type':'application/javascript'}}),Response.redirect('https://outside.test')]) {
      expect((await authorEntry(route,async()=>invalid)).status).toBe(404);
    }
    process.env.AUTHOR_WORKSPACE='0';
    expect((await authorEntry(route,async()=>Response.json({}))).status).toBe(404);
  } finally {
    if(initial===undefined)delete process.env.AUTHOR_WORKSPACE;
    else process.env.AUTHOR_WORKSPACE=initial;
  }
});

test('作者端桌面图标只服务固定 PNG，停用后与其他作者资源一同关闭',async()=>{
  const root=mkdtempSync(join(tmpdir(),'utterlog-author-icon-'));
  const original=config.adminDistDir;
  const initial=process.env.AUTHOR_WORKSPACE;
  const get=(path:string,method='GET')=>authorEntry(
    new Request('https://author.test'+path,{method}), async()=>{throw Error('unexpected SSR')},
  );
  try {
    const dir=join(root,'author');
    mkdirSync(dir);
    const icon=Buffer.from([137,80,78,71,13,10,26,10]);
    writeFileSync(join(dir,'apple-touch-icon.png'),icon);
    writeFileSync(join(dir,'private.png'),icon);
    config.adminDistDir=join(root,'client');
    process.env.AUTHOR_WORKSPACE='1';
    for(const path of ['/apple-touch-icon.png','/favicon.ico']){
      const response=await get(path);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(icon));
      const head=await get(path,'HEAD');
      expect(head.status).toBe(200);
      expect(head.body).toBeNull();
      expect((await get(path,'POST')).status).toBe(404);
    }
    expect((await get('/private.png')).status).toBe(404);
    process.env.AUTHOR_WORKSPACE='0';
    expect((await get('/apple-touch-icon.png')).status).toBe(404);
    expect((await get('/favicon.ico')).status).toBe(404);
  } finally {
    config.adminDistDir=original;
    if(initial===undefined)delete process.env.AUTHOR_WORKSPACE;
    else process.env.AUTHOR_WORKSPACE=initial;
    rmSync(root,{recursive:true,force:true});
  }
});
