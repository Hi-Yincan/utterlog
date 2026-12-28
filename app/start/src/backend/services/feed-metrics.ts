/**
 * 订阅条目原文热度（浏览量 / 评论量）。
 *
 * 订阅页除了按发布时间（最新）排序，还支持按原文热度（最热）排序。
 * RSS 本身不带浏览 / 评论数据，这里对能识别为 Utterlog 站点的原文链接，
 * 直接请求对方公开 API（/api/v1/posts/by-display-id/:id 或 /slug/:slug）
 * 读取 view_count / comment_count，把结果缓存在 feed_items /
 * feed_external_items 的列里，避免每次打开订阅页都去打一遍外站。
 */

import { table } from '../config';
import { exec, many, nowUnix } from '../db/helpers';
import { normalizeSiteHost } from '@shared/link-match';

export type FeedMetricRow = {
  id: number;
  link?: string;
  origin?: string;
  view_count?: number;
  comment_count?: number;
  metrics_updated_at?: number;
};

export type FeedMetrics = {
  view_count: number;
  comment_count: number;
};

/** 成功结果缓存 1 小时；失败的 Utterlog 探测 5 分钟后重试。 */
const METRICS_TTL_SECONDS = 60 * 60;
const FAILURE_RETRY_SECONDS = 5 * 60;
const METRICS_TIMEOUT_MS = 2000;
const METRICS_CONCURRENCY = 6;

/**
 * 文章链接 → 原文站点的公开文章 API。
 *
 * 只认 Utterlog 常见的两种固定链接形态：
 *   - /archives/<display_id>  （以及其它以纯数字 id 结尾的固定链接）
 *   - /posts/<slug>
 * 其它 CMS 的固定链接不去猜，返回 null（后续也不会反复重试）。
 */
export function feedMetricsApiUrl(link: unknown): string | null {
  const raw = String(link || '').trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = normalizeSiteHost(url.hostname);
  if (!host) return null;
  const origin = `${url.protocol}//${host}`;
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  const last = decodeURIComponent(segments[segments.length - 1] || '');
  if (/^\d+$/.test(last)) {
    return `${origin}/api/v1/posts/by-display-id/${last}`;
  }
  if (segments[segments.length - 2] === 'posts' && last) {
    return `${origin}/api/v1/posts/slug/${encodeURIComponent(last)}`;
  }
  return null;
}

/** 热度分：浏览量 + 评论量 × 5。评论比一次浏览更重，但浏览仍是主量。 */
export function feedHeat(viewCount: unknown, commentCount: unknown): number {
  const views = Math.max(0, Number(viewCount) || 0);
  const comments = Math.max(0, Number(commentCount) || 0);
  return views + comments * 5;
}

async function fetchMetricsAt(apiUrl: string): Promise<FeedMetrics | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), METRICS_TIMEOUT_MS);
  try {
    const response = await fetch(apiUrl, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null) as {
      success?: boolean;
      data?: { view_count?: unknown; comment_count?: unknown };
    } | null;
    if (!payload?.success || !payload.data || typeof payload.data !== 'object') return null;
    return {
      view_count: Math.max(0, Math.floor(Number(payload.data.view_count) || 0)),
      comment_count: Math.max(0, Math.floor(Number(payload.data.comment_count) || 0)),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

type RefreshResult = {
  metrics: FeedMetrics | null;
  supported: boolean;
};

const inFlight = new Map<string, Promise<RefreshResult>>();

async function refreshRow(row: FeedMetricRow): Promise<RefreshResult> {
  const origin = row.origin === 'external' ? 'external' : 'rss';
  const tableName = origin === 'external' ? table('feed_external_items') : table('feed_items');
  const id = Number(row.id);
  const apiUrl = feedMetricsApiUrl(row.link);
  if (!Number.isFinite(id) || !apiUrl) {
    return { metrics: null, supported: false };
  }
  const metrics = await fetchMetricsAt(apiUrl);
  const now = nowUnix();
  // 成功的 1 小时内不重取；失败的 5 分钟后允许重试（写一个「提前 TTL - 5min」
  // 的时间戳，ensureFeedMetrics 的 TTL 判断会在 5 分钟后把它当作过期）。
  const storedAt = metrics ? now : now - METRICS_TTL_SECONDS + FAILURE_RETRY_SECONDS;
  await exec(
    `update ${tableName} set view_count = $1, comment_count = $2, metrics_updated_at = $3 where id = $4`,
    [metrics?.view_count ?? Number(row.view_count || 0), metrics?.comment_count ?? Number(row.comment_count || 0), storedAt, id],
  ).catch(() => {});
  return { metrics, supported: true };
}

function ensureRow(row: FeedMetricRow): Promise<RefreshResult> {
  const origin = row.origin === 'external' ? 'external' : 'rss';
  const id = Number(row.id);
  if (!Number.isFinite(id)) return Promise.resolve({ metrics: null, supported: false });
  const apiUrl = feedMetricsApiUrl(row.link);
  const key = `${origin}:${id}`;
  let task = inFlight.get(key);
  if (!task) {
    task = refreshRow(row).catch(() => ({ metrics: null, supported: false } as RefreshResult));
    const tracked = task.finally(() => {
      if (inFlight.get(key) === tracked) inFlight.delete(key);
    });
    inFlight.set(key, tracked);
    task = tracked;
  }
  return task.then((result) => {
    const applied: RefreshResult = result.supported
      ? result
      : { metrics: null, supported: false };
    if (applied.supported) {
      row.view_count = applied.metrics?.view_count ?? Number(row.view_count || 0);
      row.comment_count = applied.metrics?.comment_count ?? Number(row.comment_count || 0);
      row.metrics_updated_at = applied.metrics
        ? nowUnix()
        : nowUnix() - METRICS_TTL_SECONDS + FAILURE_RETRY_SECONDS;
    } else if (apiUrl) {
      // 抓取失败但属于支持的站点：同样记一个 5 分钟后的重试时间戳。
      row.metrics_updated_at = nowUnix() - METRICS_TTL_SECONDS + FAILURE_RETRY_SECONDS;
    } else {
      // 不认识的站点：标记为已处理，1 小时内不再尝试（其实无网络请求）。
      row.metrics_updated_at = nowUnix();
      void exec(
        `update ${origin === 'external' ? table('feed_external_items') : table('feed_items')}
         set metrics_updated_at = $1 where id = $2`,
        [nowUnix(), id],
      ).catch(() => {});
    }
    return applied;
  });
}

/**
 * 刷新一批订阅条目的热度。
 *
 * - 只处理缓存过期或从未抓过的行；
 * - 同一行在并发请求间复用同一个 in-flight promise；
 * - 一次最多并发 6 个外站请求，避免拖慢主请求或打爆朋友站点。
 */
export async function ensureFeedMetrics(rows: FeedMetricRow[]): Promise<void> {
  const now = nowUnix();
  const due = rows.filter((row) => Number(row.metrics_updated_at || 0) <= now - METRICS_TTL_SECONDS);
  if (due.length === 0) return;
  for (let i = 0; i < due.length; i += METRICS_CONCURRENCY) {
    await Promise.all(due.slice(i, i + METRICS_CONCURRENCY).map((row) => ensureRow(row)));
  }
}

/**
 * 后台定时刷新（feed-cron 每轮调用）：把最近 30 天窗口内条目的热度都预热一遍，
 * 这样用户打开订阅页或切到「最热」时直接命中数据库缓存，不用等外站 API。
 */
export async function refreshRecentFeedMetrics(): Promise<void> {
  const since = nowUnix() - 30 * 24 * 3600;
  const [rssRows, externalRows] = await Promise.all([
    many<FeedMetricRow>(
      `select id, link, 'rss' as origin, view_count, comment_count, metrics_updated_at
       from ${table('feed_items')} where pub_date >= $1`,
      [since],
    ).catch(() => []),
    many<FeedMetricRow>(
      `select id, link, 'external' as origin, view_count, comment_count, metrics_updated_at
       from ${table('feed_external_items')} where pub_date >= $1`,
      [since],
    ).catch(() => []),
  ]);
  await ensureFeedMetrics([...rssRows, ...externalRows]);
}
