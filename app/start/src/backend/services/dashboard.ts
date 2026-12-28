import { cpus, freemem, loadavg, totalmem } from 'node:os';
import { statfsSync } from 'node:fs';
import { table } from '../config';
import { many, one } from '../db/helpers';
import { optionValue } from '../db/options';
import { siteTimeZone } from './options';
import { recentPublishedPosts, recentReaderComments } from '../public-read';
import { publishingTotals } from './archive';
import { siteDateString } from './site-age';
import { getHostOsInfo, parsePostgresVersion, resolveHostPublicIp } from '../system/host';
import { appVersion, getCpuPercent, getHostUptimeLabel, getHostUptimeSeconds } from '../system/metrics';

function diskStats(path = '/') {
  try {
    const stat = statfsSync(path);
    const blockSize = Number(stat.bsize);
    const total = Number(stat.blocks) * blockSize;
    // 跟 df 一个口径：已用取 blocks-bfree（真实占用），可用取 bavail（普通用户
    // 可用，不含预留块）；百分比按 used/(used+avail) 算。若沿用 total-bavail，
    // ext4 默认给 root 预留的那 5% 会被记成已用——这台机上就是凭空多出 4G。
    const free = Number(stat.bavail) * blockSize;
    const used = Math.max(0, (Number(stat.blocks) - Number(stat.bfree)) * blockSize);
    const denominator = used + free;
    return { total, free, used, percent: denominator > 0 ? Math.round((used / denominator) * 100) : 0, path };
  } catch {
    return { total: 0, free: 0, used: 0, percent: 0, path };
  }
}

export async function systemStatusPayload() {
  const geoProvider = await optionValue('ip_geo_provider', 'ipx');
  const [postCount, commentCount, linkCount, dbVersion, hostIp] = await Promise.all([
    one<{ count: string }>(`select count(*)::text as count from ${table('posts')} where type = 'post'`).catch(() => null),
    one<{ count: string }>(`select count(*)::text as count from ${table('comments')}`).catch(() => null),
    one<{ count: string }>(`select count(*)::text as count from ${table('links')}`).catch(() => null),
    one<{ server_version: string }>('show server_version').catch(() => null),
    resolveHostPublicIp(geoProvider),
  ]);
  const osInfo = getHostOsInfo();
  const totalMemory = totalmem();
  const freeMemory = freemem();
  const usedMemory = totalMemory - freeMemory;
  const version = appVersion();
  return {
    status: 'ok',
    time: new Date().toISOString(),
    bun: true,
    version,
    versions: { app: version, bun: Bun.version },
    server: { runtime: `Bun ${Bun.version}`, app: 'utterlog-bun', os: osInfo.label, os_id: osInfo.id,
      os_name: osInfo.name, os_version: osInfo.version, os_icon: osInfo.icon, uptime: getHostUptimeLabel(),
      uptime_seconds: getHostUptimeSeconds(), ip: hostIp.ip, country_code: hostIp.country_code, ip_source: hostIp.source },
    cpu: { cores: cpus().length || 1, percent: getCpuPercent() },
    memory: { total: totalMemory, used: usedMemory, total_gb: Number((totalMemory / 1024 ** 3).toFixed(2)),
      used_gb: Number((usedMemory / 1024 ** 3).toFixed(2)), percent: totalMemory > 0 ? Math.round((usedMemory / totalMemory) * 100) : 0 },
    disk: diskStats('/'),
    load: { avg: loadavg() },
    database: { connected: true, driver: 'postgresql', version: parsePostgresVersion(dbVersion?.server_version || '') },
    cache: { mode: 'memory' },
    counts: { posts: Number(postCount?.count || 0), comments: Number(commentCount?.count || 0), links: Number(linkCount?.count || 0) },
    posts: Number(postCount?.count || 0),
  };
}

export async function adminStatsPayload() {
  const timeZone = await siteTimeZone();
  const today = siteDateString(new Date(), timeZone);
  const [archive, links, media, terms, todayVisits, trend, todo] = await Promise.all([
    publishingTotals(timeZone),
    one<{ count: string }>(`select count(*)::text as count from ${table('links')}`).catch(() => null),
    one<{ count: string }>(`select count(*)::text as count from ${table('media')}`).catch(() => null),
    one<{ categories: string; tags: string }>(
      `select count(*) filter (where type = 'category')::text as categories,
              count(*) filter (where type = 'tag')::text as tags from ${table('metas')}`,
    ).catch(() => null),
    one<{ count: string }>(
      `select count(*)::text as count from ${table('access_logs')}
       where created_at >= extract(epoch from (($2::date)::timestamp at time zone $1))::bigint
         and created_at < extract(epoch from ((($2::date + 1))::timestamp at time zone $1))::bigint`,
      [timeZone, today],
    ).catch(() => null),
    many<Record<string, unknown>>(
      `select to_char(to_timestamp(created_at) at time zone $1, 'MM-DD') as date, count(*)::int as visits,
              count(distinct coalesce(nullif(visitor_id,''), ip))::int as visitors
       from ${table('access_logs')}
       where created_at >= extract(epoch from ((($2::date - 29))::timestamp at time zone $1))::bigint
       group by date order by date asc`, [timeZone, today],
    ).catch(() => []),
    // 概览页顶部「待办」用：只有非零项才会显示出来。友链申请走 status=0
    // （前台 /links/apply 写入），已通过的是 status=1。
    one<{ pending_comments: string; drafts: string; link_requests: string }>(
      `select
         (select count(*) from ${table('comments')} where status = 'pending')::text as pending_comments,
         (select count(*) from ${table('posts')} where type = 'post' and status = 'draft' and deleted_at = 0)::text as drafts,
         (select count(*) from ${table('links')} where status = 0)::text as link_requests`,
    ).catch(() => null),
  ]);
  return { posts: archive.post_count, comments: archive.comment_count, links: Number(links?.count || 0),
    media: Number(media?.count || 0), categories: Number(terms?.categories || 0), tags: Number(terms?.tags || 0),
    total_views: archive.total_views, today_visits: Number(todayVisits?.count || 0), total_words: archive.word_count,
    days: archive.days, trend,
    todo: {
      pending_comments: Number(todo?.pending_comments || 0),
      drafts: Number(todo?.drafts || 0),
      link_requests: Number(todo?.link_requests || 0),
    } };
}

async function recentMomentComments() {
  // 概览页说说评论只列「外来读者」的评论：博主免登录时自己的评论也会落库
  // （is_admin 按邮箱匹配站长标记），概览是给站长看外部反馈的入口，
  // 自己的回复混进来没意义。is_admin 才是博主身份的唯一真源，
  // 不要按昵称/邮箱再猜一遍（站长可能换昵称）。
  return many(
    `select mc.id, mc.author_name as author, mc.content, mc.created_at, mc.is_admin,
            left(regexp_replace(coalesce(m.content, ''), E'\\s+', ' ', 'g'), 40) as moment_content
     from ${table('moment_comments')} mc
     left join ${table('moments')} m on m.id = mc.moment_id
     where coalesce(mc.is_admin, false) = false
     order by mc.created_at desc, mc.id desc limit 5`,
  ).catch(() => []);
}

export async function adminDashboardPayload() {
  // Use the same visibility and redaction rules as the lists, without their unused pagination queries.
  const [stats, posts, comments, momentComments] = await Promise.all([
    adminStatsPayload(),
    recentPublishedPosts({ perPage: 5, authed: true }),
    recentReaderComments({ perPage: 5, authed: true }),
    recentMomentComments(),
  ]);
  return {
    stats,
    recent_posts: posts,
    recent_comments: comments,
    recent_moment_comments: momentComments,
  };
}
