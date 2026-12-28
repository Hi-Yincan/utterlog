import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import doc from '../../app/shared/api/reading.openapi.json';
import { entries, examplePath } from '../../app/start/src/lib/reading-guide';

// Run against the compiled, installed site in test-host-update.sh, never a deployment.
// Only issue anonymous reads and a CORS preflight. Never follow redirects.
const origin = process.env.UTTERLOG_HTTP_TEST_ORIGIN;
const suite = origin ? describe : describe.skip;
async function read(path: string, expected = 200, method = 'GET', accept = '*/*') {
  if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !path.startsWith('/')) {
    throw new Error('Expected an explicit loopback test origin and a local path');
  }
  const response = await fetch(origin + path, {
    method, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(4000), headers: { Accept: accept },
  });
  expect(response.status, method + ' ' + path).toBe(expected);
  return response;
}

async function json(path: string, status = 200) {
  const response = await read(path, status);
  expect(response.headers.get('content-type')).toStartWith('application/json');
  return response.json();
}

// Zod resolves JSON Schema definitions from $defs. Only the data payload
// needs local references here. The two supported meta shapes are tested separately.
function validator(schema: object) {
  const standalone = JSON.stringify({ $defs: doc.components.schemas, ...schema }, (key, value) =>
    key === '$ref' ? value.replace('#/components/schemas/', '#/$defs/') : value);
  return z.fromJSONSchema(JSON.parse(standalone));
}

suite('compiled HTTP contracts', () => {
  test('the public guide and its download use the same approved operations', async () => {
    const page = await (await read('/api-docs?operation=getPostBySlug')).text();
    expect(page).toContain('href="/api-docs/openapi.json"');
    expect(page).toContain('/api/v1/posts/slug/');
    expect(await json('/api-docs/openapi.json')).toEqual(doc);
  });

  for (const entry of entries) {
    test(entry.operationId + ' serves the documented response shape and visibility', async () => {
      const { get } = doc.paths[entry.path as keyof typeof doc.paths];
      const media = get.responses['200'].content['application/json'];
      const data = validator(media.schema.properties.data);
      const paged = 'page' in media.example.meta;
      const meta = validator(paged ? doc.components.schemas.PageMeta : doc.components.schemas.Meta);
      const result = await json(examplePath(entry));
      expect(result.success).toBe(true);
      expect(data.safeParse(media.example.data).success).toBe(true);
      const parsed = data.safeParse(result.data);
      if (!parsed.success) throw new Error(parsed.error.issues.map(i => i.path.join('.') + ' ' + i.code).join(', '));
      expect(meta.safeParse(result.meta).success).toBe(true);
      if (Array.isArray(result.data)) expect(result.data.length).toBeGreaterThan(0);
      if (entry.operationId === 'listPosts') {
        for (const row of result.data) {
          expect(row.status).toBe('publish');
          expect(row).not.toHaveProperty('content');
          expect(row).not.toHaveProperty('embedding');
        }
      }
      if (entry.operationId === 'listMoments' || entry.operationId === 'listRecentMomentTags') {
        expect(JSON.stringify(result.data)).not.toContain('test_private_topic');
      }
      if ('oneOf' in media.schema.properties.meta) {
        const picker = await json(entry.path);
        expect(validator(doc.components.schemas.Meta).safeParse(picker.meta).success).toBe(true);
        expect(picker.meta).not.toHaveProperty('page');
        expect(data.safeParse(picker.data).success).toBe(true);
      }
      if ('404' in get.responses) {
        const missing = await json(entry.path.replace(/\{\w+\}/, '99999999'), 404);
        expect(validator(doc.components.schemas.ApiError).safeParse(missing).success).toBe(true);
      }
    });
  }

  test('wrong verbs never render HTML, OPTIONS and implicit HEAD remain usable', async () => {
    for (const accept of ['*/*', 'text/html', 'application/json']) {
      const rejected = await read('/api/v1/import/wordpress', 405, 'GET', accept);
      expect(rejected.headers.get('allow')?.split(/,\s*/).sort()).toEqual(['OPTIONS', 'POST']);
      expect(rejected.headers.get('cache-control')).toContain('no-store');
      expect(await rejected.json()).toMatchObject({ success: false, error: { code: 'METHOD_NOT_ALLOWED' } });
    }
    expect((await read('/api/v1/posts', 200, 'HEAD')).body).toBeNull();
    expect((await read('/api/v1/import/wordpress', 204, 'OPTIONS')).body).toBeNull();
    expect(await json('/api/v1/unmatched/route/does/not/exist', 404)).toHaveProperty('error.code', 'NOT_FOUND');
    expect((await read('/api/v1/feed')).headers.get('content-type')).toStartWith('application/rss+xml');
    expect((await read('/api/v1/feed', 200, 'GET', 'text/html')).headers.get('content-type')).toStartWith('text/html');
  });

  test('anonymous probes are minimal and management endpoints still require a session', async () => {
    expect(Object.keys((await json('/api/v1/system/status')).data).sort()).toEqual(['status', 'time']);
    expect(await json('/api/v1/posts/slug/hidden-draft', 404)).toHaveProperty('error.code', 'NOT_FOUND');
    for (const path of ['admin/bootstrap', 'admin/options', 'comments/pending-count']) {
      expect(await json('/api/v1/' + path, 401)).toHaveProperty('error.code', 'UNAUTHORIZED');
    }
  });
});
