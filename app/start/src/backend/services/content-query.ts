import type { ContentResource } from '../../../../shared/api/domains';
import { table } from '../config';
import { many, one } from '../db/helpers';
import { pageMeta } from '../pagination';
import { stripSiteOrigin, stripSiteOriginList } from '../public-post-fields';
import { friendLinkAvatar, lastPostAtByFeed } from './friend-links';

/** Every registered resource has a status column. Unknown and missing columns must not bypass filtering. */
const publicStatuses = {
  albums: 'public', books: 'publish', games: 'publish', goods: 'publish', links: 1,
  movies: 'publish', music: 'publish', playlists: 'publish', videos: 'publish',
} as const satisfies Record<ContentResource, string | number>;

export function contentStatus(resource: ContentResource, admin: boolean, status?: string) {
  if (!admin) return publicStatuses[resource];
  if (!status) return undefined;
  if (resource !== 'links') return status;
  const value = Number.parseInt(status, 10);
  return Number.isFinite(value) ? value : publicStatuses.links;
}

/**
 * 友链行的对外形态。
 *
 * `email` 存的是友链站长的邮箱，只用来算 Gravatar。这个接口是 `select *` 直出的，
 * 后台和前台共用同一条路径 —— 不在这里剥掉，回填邮箱之后就等于把一批站长的
 * 邮箱挂到了公网上。后台（authed）保留原样，友链编辑表单要能回填。
 *
 * 两边都补上算好的 `avatar`：有 logo 用 logo，其次 Gravatar，都没有交给前台
 * 回落到 favicon 服务。
 */
export function publicLinkRow(row: Record<string, unknown>, authed?: boolean) {
  const email = String(row.email || '');
  const avatar = friendLinkAvatar({ email, logo: String(row.logo || ''), iconUrl: String(row.icon_url || '') }, 256);
  if (authed) return { ...row, avatar };
  const { email: _omitted, ...rest } = row;
  // 友链表也有同步来源标识（source_site_uuid / source_type / source_id）——
  // 公开接口整行直出就会把本站的同步拓扑挂出去。
  return { ...stripSiteOrigin(rest), avatar };
}

export interface ContentListOptions {
  page?: number;
  perPage?: number;
  status?: string;
  authed?: boolean;
  signal?: AbortSignal;
}

/** Both transports share the status predicate, pagination, friend badge and field redaction.
 * SSR keeps the historical id tie-breaker and best-effort fallback. The API propagates SQL failures.
 */
export async function readContentPage(
  resource: ContentResource,
  options: ContentListOptions,
  mode: 'api' | 'public',
) {
  const admin = mode === 'api' && options.authed === true;
  const page = Math.max(1, Math.floor(options.page || 1));
  const perPage = Math.min(500, Math.max(1, Math.floor(options.perPage || 20)));
  const status = contentStatus(resource, admin, options.status);
  const params = status === undefined ? [] : [status];
  const where = status === undefined ? '' : 'where status = $1';
  const order = resource === 'links'
    ? 'case when order_num > 0 then order_num else id end asc, id asc'
    : resource === 'albums' ? 'sort_order asc, created_at desc'
    : mode === 'public' ? 'created_at desc, id asc' : 'created_at desc';
  const countQuery = one<{ count: string }>(
    `select count(*)::text as count from ${table(resource)} ${where}`, params, options.signal,
  );
  const listQuery = many<Record<string, unknown>>(
    `select * from ${table(resource)} ${where} order by ${order}
     limit $${params.length + 1} offset $${params.length + 2}`,
    [...params, perPage, (page - 1) * perPage], options.signal,
  );
  const [totalRow, rows] = await Promise.all([
    mode === 'public' ? countQuery.catch(() => null) : countQuery,
    mode === 'public' ? listQuery.catch(() => []) : listQuery,
  ]);
  const meta = pageMeta(Number(totalRow?.count || 0), page, perPage);
  if (resource !== 'links') return { rows: Array.from(stripSiteOriginList(rows, admin)), meta };
  const lastByRss = rows.length
    ? await lastPostAtByFeed(rows.map(row => String(row.rss_url || '')))
    : new Map<string, number>();
  return {
    rows: rows.map(row => ({
      ...publicLinkRow(row, admin),
      last_post_at: lastByRss.get(String(row.rss_url || '').trim()) || 0,
    })),
    meta,
  };
}
