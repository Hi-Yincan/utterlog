import { beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import { commentListOptions, metaListOptions, postListOptions } from '../src/server/list-queries';
import { contentResources } from '../../shared/api/domains';

// Count data-layer round trips, without conflating them with network time or query-plan costs.
// This file runs in isolation. No production module can reach a database via the mocked helpers.
type Query = { sql: string; args: unknown[]; signal?: AbortSignal };
const queries: Query[] = [];
let rowCount = 0;
function log(sql: string, args: unknown[] = [], signal?: AbortSignal) {
  queries.push({ sql: sql.replace(/\s+/g, ' '), args, signal });
}
mock.module('../src/backend/db/helpers', () => ({
  one: async (sql: string, args?: unknown[], signal?: AbortSignal) => {
    log(sql, args, signal);
    return { total: '12', bots: '3', visitors: '8', oldest: '125', pending: '7', spam: '2', count: '5',
      words: '55', first_at: '1650000000', tags: '4', categories: '2', drafts: '1' };
  },
  many: async (sql: string, args?: unknown[], signal?: AbortSignal) => {
    log(sql, args, signal);
    if (sql.includes('select c.*')) return Array.from({ length: rowCount }, (_, i) => ({
      id: i + 1, post_id: 5, content: '测试', author_email: 'author-' + i + '@example.test', user_id: i + 10,
    }));
    if (sql.includes('select * from') && sql.includes('books')) return [{ id: 1, title: '样例', source_id: 'private' }];
    return [];
  },
  exec: async (sql: string) => { throw new Error('Unexpected write ' + sql); },
  nowUnix: () => 1740000000,
  intParam: (raw: string) => Number(raw),
  pageParams: () => ({ page: 1, perPage: 20, offset: 0 }),
}));
mock.module('../src/backend/db/options', () => ({
  optionValue: async (_: string, fallback = '') => fallback,
  invalidateOptionCache: () => {},
  saveOption: async () => { throw new Error('unexpected save'); },
}));
let dashboard: typeof import('../src/backend/services/dashboard');
let archive: typeof import('../src/backend/services/archive');
let comments: typeof import('../src/backend/services/comments');
let analytics: typeof import('../src/backend/services/analytics-maintenance');
let meta: typeof import('../src/backend/services/metas');
let content: typeof import('../src/backend/services/content-query');
let read: typeof import('../src/backend/public-read');
beforeAll(async () => {
  dashboard = await import('../src/backend/services/dashboard');
  archive = await import('../src/backend/services/archive');
  comments = await import('../src/backend/services/comments');
  analytics = await import('../src/backend/services/analytics-maintenance');
  meta = await import('../src/backend/services/metas');
  content = await import('../src/backend/services/content-query');
  read = await import('../src/backend/public-read');
  await dashboard.adminDashboardPayload(); // populate the friend index
});
beforeEach(() => { queries.length = 0; rowCount = 0; });

describe('API query budgets with warm option and friend caches', () => {
  test('overview skips both archive timelines, dashboard skips per-list totals', async () => {
    expect(await dashboard.adminStatsPayload()).toMatchObject({ posts: 5, total_words: 55, categories: 2, tags: 4 });
    expect(queries.length).toBeLessThanOrEqual(9);
    expect(queries.some(q => /group by year, month|interval '1 year'/.test(q.sql))).toBe(false);
    queries.length = 0;
    expect((await dashboard.adminDashboardPayload()).stats).toMatchObject({ posts: 5 });
    expect(queries.length).toBeLessThanOrEqual(13);
    queries.length = 0;
    expect(await archive.archiveStatsPayload()).toMatchObject({ post_count: 5, heatmap: [], archives: [] });
    expect(queries.length).toBeLessThanOrEqual(5);
  });

  test('single-statement aggregates retain their legacy field names', async () => {
    expect(await analytics.adminAnalyticsStatsPayload()).toEqual({
      total_rows: 12, bot_rows: 3, real_rows: 9, unique_visitors: 8, oldest_ts: 125,
    });
    expect(queries).toHaveLength(1);
    queries.length = 0;
    expect(await comments.adminCommentPendingCounts()).toEqual({ count: 7, pending: 7, spam: 2 });
    expect(queries).toHaveLength(1);
  });

  test('a page of 100 authors issues the same number of statements as a single author', async () => {
    for (const size of [1, 100]) {
      queries.length = 0;
      rowCount = size;
      const result = await read.listComments({ perPage: size });
      expect(result.data).toHaveLength(size);
      expect(queries.length).toBeLessThanOrEqual(4);
      expect(queries.filter(q => q.sql.includes(' = any('))).toHaveLength(2);
    }
  });

  test('picker mode skips the count, explicit paging keeps metadata', async () => {
    const picker = metaListOptions(new URLSearchParams('include_empty=true'), 'tag', false);
    expect(picker).toMatchObject({ includeEmpty: true, perPage: 500, paginated: false });
    expect((await meta.listMetaRecords('tag', picker)).meta).toBeNull();
    expect(queries).toHaveLength(1);
    expect(queries[0].sql).not.toContain('count(*)');
    queries.length = 0;
    const page = metaListOptions(new URLSearchParams('q=apple&limit=2'), 'tag', false);
    expect((await meta.listMetaRecords('tag', page)).meta).toMatchObject({ per_page: 2, total: 5, total_pages: 3 });
    expect(queries).toHaveLength(2);
  });

  test('content reads filter both count and rows with identical visibility and propagate cancellation', async () => {
    const signal = new AbortController().signal;
    for (const name of contentResources) {
      for (const mode of ['api', 'public'] as const) {
        queries.length = 0;
        const result = await content.readContentPage(name, { authed: mode === 'public', signal, status: 'draft', perPage: 9999 }, mode);
        const expected = name === 'links' ? 1 : name === 'albums' ? 'public' : 'publish';
        expect(queries).toHaveLength(2);
        expect(result.meta.per_page).toBe(500);
        for (const q of queries) {
          expect(q.signal).toBe(signal);
          expect(q.sql).not.toContain('information_schema');
          expect(q.sql).toContain('where status = $1');
          expect(q.args[0]).toEqual(expected);
        }
        if (name === 'books') expect(result.rows[0]).not.toHaveProperty('source_id');
      }
    }
  });

  test('public callers cannot select management filters', () => {
    const q = new URLSearchParams('status=draft&user_id=4&search=q&limit=30&category_id=5');
    expect(postListOptions(q, false)).toMatchObject({ status: 'publish', search: 'q', categoryId: 5, perPage: 30 });
    expect(postListOptions(q, true)).toMatchObject({ status: 'draft', authed: true });
    expect(commentListOptions(q, false)).toMatchObject({ status: 'approved', search: '', userId: 0, perPage: 20 });
    expect(commentListOptions(q, true)).toMatchObject({ status: 'draft', search: 'q', userId: 4, viewerIsAdmin: true });
  });
});
