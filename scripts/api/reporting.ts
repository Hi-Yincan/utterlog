import { add, choice, fields, html, id, loose, none, number, paging, param, textList } from './definition';
import { articleGrowth, growthQuery } from '../../app/shared/api/growth';
import { array, boolean, integer, jsonBody, nullable, object, string, query, inputSchema } from './openapi';

const rows = array({ type: 'object' });
const period = param('period', '默认 24h，year 为自然年', choice('24h', '7d', '30d', 'year', '365d', 'all'));
const breakdown = fields(['browsers', 'os', 'devices', 'countries'], rows);
const address = fields(['country', 'country_code', 'province', 'city']);
const online = loose({ visitor_id: string, ts: integer, name: string, avatar: string, city: string, country: string, region: string });
add('GET /analytics', { params: [period],
  data: object({ summary: object({ total_visits: integer, unique_ips: integer, unique_pages: integer }),
    top_pages: rows, top_referers: rows, ...breakdown, hourly: rows, daily: rows, recent: rows }),
});
add('GET /analytics/breakdown', {
  params: [period, param('dimension', '维度，默认 all', choice('all', 'browser', 'os', 'device', 'country'))],
  data: object({ period: string, visits: integer, unique_visitors: integer, ...breakdown }, ['period', 'visits', 'unique_visitors']),
  errors: [400],
});
add('GET /analytics/geoip', {
  params: [param('ip', '默认请求来源 IP'), param('provider', '查询服务商')],
  data: loose({ ...address, provider: string, ip: string, latitude: number, longitude: number, unavailable: boolean }),
});
add('GET /analytics/logs', {
  params: paging, paginated: true, data: array(loose({ id: { type: ['integer', 'string'], description: 'bigint，驱动可返回十进制字符串' }, path: nullable('string'), browser: string, os: string, ip: string,
    visitor_id: string, created_at: integer })), note: '原始访问记录仅供管理员查看，勿写入浏览器日志。',
});
add('GET /analytics/map', {
  params: [period], data: object({ points: array(object({ lat: number, lon: number, country: string, city: string, region: string,
    code: string, count: integer })), rows }),
});
add('GET /analytics/online', { data: object({ online: array(online), count: integer }) });
add('GET /analytics/growth', {
  params: query(growthQuery), data: inputSchema(articleGrowth), errors: [400],
  note: '排除今天，按站点时区统计两个等长期间，最多返回 50 行。前期为零不报百分比。缺少采集记录不排名。文章无来源归因时明确返回原因。',
});
add('GET /analytics/posts', {
  params: [period, param('limit', '数量上限，默认 20', { ...integer, minimum: 1, maximum: 100 })],
  data: object({ posts: array(object({ id: integer, display_id: integer, slug: string, title: string, views: integer,
    unique_visitors: integer, total_views: integer })) }),
});
add('GET /analytics/visitors', { params: paging, paginated: true, data: array(loose({ visitor_id: string, visits: integer, ip: string })) });
add('GET /online', {
  params: [param('summary', '1 表示只获取最近访客和人数', choice('1', '0'))],
  data: { oneOf: [object({ enabled: boolean, count: integer, online: array(online) }),
    object({ enabled: boolean, count: integer, latest: { anyOf: [online, none] } })] },
});
add('POST /track', {
  body: loose({ path: string, visitor_id: string, fingerprint: string, referer: string }),
  data: object({ tracked: boolean, reason: string }, ['tracked']), note: '成功响应也可能被去重或跳过，检查 tracked。',
});
add('POST /track/duration', {
  body: object({ path: string, duration: { ...number, minimum: 0, maximum: 86400, description: '停留秒数' } }), data: none,
});
add('GET /visitor', {
  params: [param('email', '评论邮箱。不要保存完整请求 URL。')],
  data: object({ found: boolean, name: string, avatar: string, comment_count: integer, posts_commented: integer, total_posts: integer,
    coverage: integer, sofa_count: integer, first_comment_at: nullable('integer'), last_comment_at: nullable('integer') }, ['found']),
});
add('GET /visitor/geo', { data: object(address) });
add('GET /visitor/weather', {
  data: object({ ...fields(['temperature', 'apparent_temperature', 'humidity', 'weather_code', 'wind_speed'], { type: ['number', 'null'] }),
    is_day: boolean, timezone: string, time: string, fallback: boolean, stale: boolean }),
});
add('GET /coding', {
  params: [param('include_repos', '登录后可设为 true', boolean)], security: [{}, { bearerAuth: [] }],
  data: object({ enabled: boolean, configured: boolean, source: string, username: string, repos: rows,
    events: rows, activity_days: { type: 'array' }, contributions: { type: 'array' }, stats: { type: 'object' }, updated_at: integer },
    ['enabled', 'configured']),
});
add('GET /feed', {
  params: [param('Accept', '浏览器请求 HTML 时返回预览', string, false, 'header'),
    param('If-None-Match', '上次响应的 ETag', string, false, 'header')],
  responses: { 200: { description: 'RSS 正文或浏览器预览', content: {
    'application/rss+xml': { schema: string }, 'text/html': { schema: string },
  } }, 304: { description: '订阅内容未变，无响应体' } },
});
add('GET /i18n/current', { data: object({ locale: string }) });
add('GET /i18n/locales', { data: object({ locales: textList }) });
add('GET /i18n/{locale}', { data: { type: 'object', additionalProperties: true, description: '内置与自定义词条' }, errors: [404] });
add('GET /owner', { data: loose(fields(['nickname', 'avatar', 'bio', 'url', 'gravatar_url'], nullable('string'))) });
add('GET /rss/parse', {
  params: [param('url', '订阅源地址', string, true)], data: object({ url: string, items: rows }), errors: [400],
});
add('POST /search/rebuild', {
  request: jsonBody(loose({ limit: integer }), false), data: object({ total: integer, embedded: integer, failed: integer }),
  note: '调用已配置的嵌入模型。先确认范围和费用。', errors: [400],
});
add('GET /social/feed-stats', {
  data: object(fields(['count_7d', 'count_today', 'count_total', 'rss_count', 'last_fetched_at'], integer)),
  security: [{}, { bearerAuth: [] }],
});
add('GET /social/feed-timeline', {
  params: [...paging, param('sort', '按热度或发布时间排序', choice('hot', 'latest')), param('period', 'today 为当天，默认最近 30 天')],
  data: array(loose({ title: string, link: string, pub_date: { type: ['integer', 'string'] } })), paginated: true, security: [{}, { bearerAuth: [] }],
});
const progress = { running: boolean, force: boolean, ...fields(['started_at', 'finished_at', 'total', 'done', 'fetched', 'new_items'], integer) };
add('POST /social/fetch-feeds', {
  request: jsonBody(loose({ force: boolean }), false), params: [param('force', '也可传 1 跳过缓存')],
  data: object({ started: boolean, ...progress }), note: 'started 表示本次是否启动任务，进度另查状态接口。',
});
add('GET /social/fetch-feeds/status', { data: object(progress) });
add('GET /stats/annual', {
  params: [param('year', '报告年份，缺省或越界时 data 为 null', integer)],
  data: { anyOf: [none, object({ year: integer, posts: loose({ count: integer, words: integer, views: integer, top: rows }),
    comments: object({ count: integer, topCommenters: rows }), moments: integer, places: rows })] },
});
