import { describe, expect, test } from 'bun:test';
import { parseNativeCalls, parseCalls, parseHandlerFile, readHandlers, signature, type Endpoint } from '../../../scripts/api/surface';
import { callMatches, operations } from '../../../scripts/api/dispatch';
import { buildEntries, operation } from '../../../scripts/api/build';
import { registry } from '../../../scripts/api/registry';
import { checkReferences } from '../../../scripts/api/checks';
import { readingDocument } from '../../../scripts/api/reading';
import publicDoc from '../../shared/api/reading.openapi.json';

const handlers = operations(readHandlers());
function matching(method: string, suffix: string) {
  const call: Endpoint = { method, path: '/api/v1/' + suffix, file: 'example.ts', line: 1 };
  return callMatches(handlers, call).map(signature);
}

describe('method + actual dispatcher audit', () => {
  test('unknown, unsupported and shadowed operations never match a generic fallback', () => {
    for (const [method, path] of [
      ['DELETE', 'health'], ['POST', 'ai/logs'], ['POST', 'ai/chat'], ['GET', 'ai/conversations'],
      ['POST', 'plugins/{}/promote'], ['GET', 'nonexistent'], ['PUT', 'music/search'],
      ['DELETE', 'comments/pending-count'], ['POST', 'sync/invalid/ping'],
      ['GET', 'music/proxy/unknown/songs/{}/cover'], ['GET', 'music/proxy/local/songs/{}/unknown'],
    ]) expect(matching(method, path)).toEqual([]);
    expect(matching('GET', 'music/search')).toEqual(['GET /api/v1/music/search']);
    expect(matching('GET', 'i18n/current')).toEqual(['GET /api/v1/i18n/current']);
    expect(matching('GET', 'music/proxy/local/songs/{}/cover')).toHaveLength(1);
    expect(matching('GET', 'admin/sync/{}/sites')).toHaveLength(2);
    expect(matching('PUT', 'books/{}')).toEqual(['PUT /api/v1/books/{id}']);
    expect(matching('POST', 'plugins/{}/activate')).toHaveLength(1);
  });

  test('the smoke suite uses real operations and checks auth on protected routes', async () => {
    const script = await Bun.file('scripts/api-smoke-test.sh').text();
    const resources = script.match(/^for t in (.+); do$/m)?.[1]?.split(/\s+/) ?? [];
    const checks = [...script.matchAll(/\b(check|check_auth)\s+([A-Z]+)\s+"?\/api\/v1\/([^"\s?]+)/g)];
    expect(resources.length).toBeGreaterThan(0);
    expect(checks.length).toBeGreaterThan(50);
    for (const [, kind, method, suffix] of checks) {
      const paths = suffix === '${t}' ? resources : [suffix.replace(/\$\{\w+\}/g, '{}')];
      for (const path of paths) {
        const keys = matching(method, path);
        expect(keys, method + ' ' + path).toHaveLength(1);
        const access = registry.get(keys[0])?.access;
        expect(['admin', 'account'].includes(access ?? ''), keys[0]).toBe(kind === 'check_auth');
      }
    }
  });

  test('TypeScript generics, template paths and adjacent fetch calls keep the right verb', () => {
    const calls = parseCalls('example.ts', [
      '// api.get("/admin/example")',
      'const API_BASE = "/api/v1";',
      'api.patch<unknown, Success<User>>(`/comments/${id}/approve`);',
      'fetch(`${API_BASE}/posts?page=${next}`);',
      'fetch("/api/v1/track", { method: "post" });',
      'fetch("https://example.test/api/v1/track");',
    ].join('\n'));
    expect(calls.map(signature)).toEqual([
      'PATCH /api/v1/comments/{}/approve', 'GET /api/v1/posts', 'POST /api/v1/track',
    ]);
  });

  test('dynamic actions ignore string literals and comments in the handler', () => {
    const route = parseHandlerFile('example.ts', [
      'export const Route = createFileRoute("/api/v1/example/$action")({ server: { handlers: {',
      'GET: ({ params }) => { // params.action === "secret"',
      '  const sample = `params.action === "fake"`;',
      '  if (params.action === "total") return sample;',
      '} } } });',
    ].join('\n'));
    expect(operations(route).map(signature)).toEqual(['GET /api/v1/example/total']);
  });

  test('a comment cannot grant admin status, and a new unclassified method fails the audit', () => {
    const example = 'export const Route = createFileRoute("/api/v1/example")({ server: { handlers: { GET: () => "withAdmin()" } } });';
    const parsed = parseHandlerFile('example.ts', example);
    expect(parsed[0].admin).toBe(false);
    expect(() => buildEntries(parsed, new Map())).toThrow('缺少用途和权限登记');
    expect(() => operation(parsed[0], { access: 'public', domain: '测试', summary: '缺少说明' })).toThrow('缺少请求和响应契约');
    expect(() => parseHandlerFile('example.ts', 'export const Route = configure()')).toThrow();
    expect(() => operations([...parsed, ...parsed])).toThrow('重复接口');
    expect(() => checkReferences({ $ref: '#/components/schemas/Missing' })).toThrow('引用不存在');
    const posts = handlers.find(h => signature(h) === 'POST /api/v1/posts')!;
    expect(() => buildEntries([{ ...posts, admin: false }], new Map())).toThrow('withAdmin');
  });
});

describe('public reading reference', () => {
  test('the public file is reproducible and independent of the management catalogue', () => {
    expect(publicDoc).toEqual(readingDocument);
    checkReferences(publicDoc);
    const allowed = ['/posts', '/posts/{id}', '/posts/slug/{slug}', '/posts/by-display-id/{displayId}',
      '/categories', '/categories/{id}', '/tags', '/tags/{id}', '/moments', '/moments/recent-tags', '/archive/stats'];
    expect(Object.keys(publicDoc.paths).sort()).toEqual(allowed.map(path => '/api/v1' + path).sort());
    for (const item of Object.values(publicDoc.paths)) expect(Object.keys(item)).toEqual(['get']);
    expect(JSON.stringify(publicDoc)).not.toMatch(/x-handler|x-access|securitySchemes|authorization|refresh_token|password|\/admin\/|source_site_uuid|author_email|\/auth\//i);
  });
});

test('受限作者客户端记录统一封装里的每个实际 HTTP 动作', () => {
  const calls = parseCalls('app/admin/src/author/client.ts', [
    "this.submit('documents/' + id,{method:'PUT',data},key)",
    "this.json('runs?documentId='+id)",
    "this.send('runs/'+id+'/events',{signal})",
    "this.send('runs',{method:chosen})",
    "this.json('devices/'+id+'/revoke',{method:'POST'})",
    "this.send(path,params)",
    "fetch(this.base+path,options)",
  ].join('\n'));
  expect(calls.map(signature)).toEqual([
    'PUT /api/v1/author/documents/{}','GET /api/v1/author/runs','GET /api/v1/author/runs/{}/events',
    '? /api/v1/author/runs','POST /api/v1/author/devices/{}/revoke',
  ]);
});

test('Flutter 声明逐项核对方法和文稿标识，不能漏掉动态或重复声明',()=>{
  const sample = "write('PUT', 'documents/{documentId}')";
  const read = (rows:string) => parseNativeCalls('endpoints.dart', 'enum Endpoint {\n  '+rows+';\n}');
  expect(read(sample)).toEqual([{file:'endpoints.dart',line:2,method:'PUT',path:'/api/v1/author/documents/{documentId}'}]);
  expect(()=>read(sample+',\n  '+sample)).toThrow();
  expect(()=>read("write(method, path)")).toThrow();
  expect(()=>read("")).toThrow();
});
