import { keywordLength, queryLimit, publicPath, publicRef, titleLength } from '../../app/shared/api/keyword';
import { add, id, none } from './definition';
import { z } from 'zod';
import { pageQuery } from '../../app/shared/api/reading';
import { postInput, postPatch, postQuery } from '../../app/shared/api/articles';
import { contentResources, musicAssets, musicSources } from '../../app/shared/api/domains';
import {
  forgotPasswordSchema, loginSchema, passwordChangeSchema, profileSchema, refreshSchema, resetPasswordSchema,
} from '../../app/start/src/backend/auth/inputs';
import {
  array, boolean, inputSchema, integer, nullable, object, pathParam, query, ref, string, type Schema,
} from './openapi';

const oneCode = object({ code: string });
const delivered = object({ sent: boolean });
const postId = { ...pathParam('id', '文章主键。草稿可能使用负数，首次发布后要改用新的响应 ID'),
  schema: { type: 'integer', not: { const: 0 } } };
const account = {
  id: integer, username: string, email: string, nickname: string, avatar: string, bio: string, url: string,
  role: string, totp_enabled: boolean, utterlog_id: string, utterlog_avatar: string,
};
const tokens = {
  access_token: string, refresh_token: string, token_type: { type: 'string', const: 'Bearer' },
  expires_in: { ...integer, description: '访问令牌有效秒数' },
  expires_at: { ...integer, description: '到期时刻，Unix 秒' },
};
const term = object({
  name: string, slug: string, icon: string, description: string, parent_id: integer, seo_keywords: string,
}, ['name']);
const moment = {
  content: { type: 'string', minLength: 1 }, images: array(string), is_pinned: boolean,
  location: string, mood: string, source: string, source_id: string, source_url: string, visibility: string,
};
const status = { type: 'string', enum: ['approved', 'pending', 'spam', 'trash'] };
const comment = { author_name: string, author_email: string, author_url: string, content: string, status };
const reply = object({ id: integer, notified: boolean, notifiedTo: string, notifyReason: string }, ['id', 'notified']);
const medium = {
  id: integer, name: string, filename: string, url: string, mime_type: string, category: nullable('string'),
  size: { type: ['integer', 'string'], description: '字节。数据库 bigint 在部分响应中为字符串' }, driver: string,
};
const minimalPost = object({ id: integer, title: string, slug: string }, ['id']);
const dashboard = object({
  posts: integer, comments: integer, links: integer, media: integer, categories: integer, tags: integer,
  total_views: integer, today_visits: integer, total_words: integer, days: integer,
  trend: array(object({ date: string, visits: integer, visitors: integer })),
  todo: object({ pending_comments: integer, drafts: integer, link_requests: integer }),
});

export const internalSchemas = {
  Account: object(account),
  Tokens: object(tokens),
  AuthSession: object({ ...tokens, user: ref('Account') }),
  SecondFactor: object({ require_2fa: { type: 'boolean', const: true }, temp_token: string }),
  Profile: object({ ...account, avatar_source: string, gravatar_url: string }),
  PostCreate: inputSchema(postInput),
  PostUpdate: inputSchema(postPatch),
  Comment: object({
    id: integer, post_id: integer, parent_id: nullable('integer'), author_name: string, status: string,
    content: string, created_at: integer, is_private: boolean, masked: boolean, liked: boolean,
  }, ['id', 'content']),
  BatchResult: object({ affected: integer, ids: array(integer) }),
  Media: object(medium, ['id', 'name', 'url']),
  DashboardStats: dashboard,
};

function aliases(schema: z.ZodType, ...groups: string[][]) {
  return { ...inputSchema(schema), allOf: groups.map(names => ({ anyOf: names.map(name => ({ required: [name] })) })) };
}

// Identity schemas reuse the actual HTTP input validators. The refinements on password fields
// depend on combinations of aliases, which z.toJSONSchema alone cannot express.
add('POST /auth/login', {
  body: inputSchema(loginSchema), data: { oneOf: [ref('AuthSession'), ref('SecondFactor')] }, errors: [400, 401, 429],
  note: '启用两步验证时只返回临时凭据。五分钟内用它和动态码或备用码完成登录。',
});
add('POST /auth/totp/validate', {
  body: object({ temp_token: string, code: string }), data: ref('AuthSession'), errors: [400, 401, 429],
});
add('POST /auth/refresh', {
  body: inputSchema(refreshSchema), data: ref('Tokens'), errors: [400, 401],
  note: '返回新令牌对，不含 user。多个待重试的请求共享一次刷新，失败后停止自动重试。',
});
add('POST /auth/logout', {
  data: none, note: '提交当前访问令牌。成功后该账号此前签发的所有登录与刷新令牌失效。',
});
add('GET /auth/me', { data: ref('Account') });
add('GET /profile', { data: ref('Profile') });
add('PUT /profile', {
  data: { anyOf: [ref('Account'), none] }, body: inputSchema(profileSchema), errors: [400],
  note: '改变邮箱或登录账号时需同时提供当前密码和发至原邮箱的 verify_code。',
});
add('POST /profile/send-code', { data: delivered, errors: [400, 429] });
add('POST /auth/forgot-password', {
  data: delivered, body: inputSchema(forgotPasswordSchema), errors: [400, 429],
  note: 'sent 表示请求已受理，不能据此判断账号是否存在或邮件是否送达。',
});
add('POST /auth/reset-password', {
  data: none, body: aliases(resetPasswordSchema, ['token', 'reset_token'], ['new_password', 'password', 'newPassword']),
  errors: [400, 401, 429],
});
add('PUT /auth/password', {
  data: none, body: aliases(passwordChangeSchema, ['old_password', 'oldPassword', 'current_password', 'currentPassword'],
    ['new_password', 'newPassword'], ['verify_code', 'verifyCode']), errors: [400],
});
add('POST /auth/totp/setup', { data: object({ secret: string, uri: string, qr_code: string }), errors: [400] });
add('POST /auth/totp/verify', { body: oneCode, data: object({ enabled: boolean, backup_codes: array(string) }), errors: [400] });
add('POST /auth/totp/disable', { body: object({ password: string, code: string }), data: object({ enabled: boolean }), errors: [400] });
add('GET /auth/passkey/available', { data: object({ available: boolean, registered: integer }) });
add('GET /passkeys', { data: array(object({ id: integer, name: string, sign_count: integer }, ['id'])) });
add('DELETE /passkeys/{id}', { data: none });
for (const flow of ['login', 'register']) {
  add(`POST /auth/passkey/${flow}/begin`, {
    data: object({ session_id: string, publicKey: { type: 'object' } }), errors: [400],
  });
  add(`POST /auth/passkey/${flow}/finish`, {
    params: [{ in: 'header', name: 'X-WebAuthn-Session', schema: string, required: false, description: 'begin 返回的 session_id，可在请求体中同名提交' }],
    body: object({ id: string, rawId: string, type: string, response: { type: 'object' }, session_id: string },
      ['id', 'rawId', 'type', 'response']),
    data: flow === 'login' ? ref('AuthSession') : object({ ok: boolean }), errors: [400],
    note: '原样提交客户端 WebAuthn 凭据 JSON，另附先前取得的会话标识。失败时重新发起挑战。',
  });
}

add('GET /posts', {
  data: array(ref('Post')), params: query(postQuery), paginated: true,
  note: '不传类型时仅查 post。管理员省略 status 时不按状态过滤。返回常用字段及角色允许的扩展字段。',
});
add('POST /posts', {
  data: id, body: ref('PostCreate'), errors: [400,404,412],
  note: '建议显式提交 type、status 与 title。草稿通常使用负 ID。未实现幂等键，超时后先核对是否已创建。',
});
add('PUT /posts/{id}', {
  data: id, params: [postId], body: ref('PostUpdate'), errors: [400, 404, 412],
  note: '只发需要修改的字段。发布时主键可能变化，采用 data.id。修改标题时若需保留旧别名，应同时提交 slug。',
});
add('DELETE /posts/{id}', { data: none, params: [postId], errors: [400, 404] });
add('GET /posts/{id}/episodes', {
  data: object({ episodes: array({ type: 'object' }), total: integer }), params: [postId], errors: [404],
});
for (const name of ['categories', 'tags']) {
  add(`POST /${name}`, { body: term, data: id });
  add(`PUT /${name}/{id}`, {
    body: term, data: id, errors: [400], note: '按完整表单提交，省略的描述、图标等可被清空。',
  });
  add(`DELETE /${name}/{id}`, { data: none, errors: [404] });
}

add('GET /comments', {
  data: array(ref('Comment')), paginated: true,
  params: query(pageQuery.extend({
    post_id: z.int().optional().describe('文章 ID'), top_level: z.boolean().optional().describe('只返回顶层评论'),
    order: z.enum(['asc', 'desc']).optional().describe('排序方向，默认 desc'),
    exclude_admin: z.boolean().optional().describe('忽略作者的评论'),
    status: z.string().optional().describe('管理员可用英文逗号分隔多个状态，默认 approved'),
    user_id: z.int().optional().describe('管理员按用户筛选'), search: z.string().optional().describe('管理员关键词筛选'),
    visitor_id: z.string().optional().describe('访客上下文，不是管理员身份证明'),
  })), note: '匿名及普通账号只读通过审核的评论。私密正文可能被隐藏，检查 masked。',
});
add('GET /comments/pending-count', { data: object({ count: integer, pending: integer, spam: integer }) });
add('POST /comments/batch', {
  body: { ...object({ ids: array(integer), all: boolean, status, action: { type: 'string', enum: ['approve', 'delete', 'spam', 'trash'] } }, ['action']),
    anyOf: [{ required: ['ids'] }, { required: ['all', 'status'], properties: { all: { const: true } } }] },
  data: ref('BatchResult'), errors: [400], note: '优先提交明确的 ids。按状态全选时超出 5000 条会报错。',
});
add('PUT /comments/{id}', { body: object({ ...comment, featured: boolean }, []), data: id, errors: [400, 404] });
add('PATCH /comments/{id}/approve', { data: id, errors: [400, 404] });
add('DELETE /comments/{id}', { data: ref('BatchResult'), errors: [400] });
add('GET /moment-comments', {
  data: object({ data: array(object({ id: integer, moment_id: integer, content: string })), meta: object({
    total: integer, page: integer, per_page: integer, total_pages: integer,
  }) }),
  params: query(pageQuery.extend({
    per_page: z.int().min(1).max(100).optional().describe('默认 20，最多 100'),
    status: z.string().optional().describe('筛选状态，默认全部'), search: z.string().optional().describe('关键词'),
  })), note: '旧版嵌套结构。列表位于 data.data，分页位于 data.meta，外层 meta 只有请求信息。',
});
add('PUT /moment-comments/{id}', { data: id, body: object(comment, []), errors: [400, 404] });
add('PATCH /moment-comments/{id}', { data: id, errors: [400, 404] });
add('DELETE /moment-comments/{id}', { data: id, errors: [400, 404] });
for (const name of ['comments', 'moment-comments']) {
  add(`POST /${name}/{id}/reply`, { body: object({ content: { ...string, minLength: 1 } }), data: reply, errors: [400, 404],
    note: '回复保存与邮件通知结果分开。notified 为 false 时不要重复发送同一回复。' });
}
add('GET /moments/{id}', {
  data: object({
    id: integer, content: string, visibility: nullable('string'), created_at: integer,
    images: { type: ['array', 'null'], items: string }, image_alts: array(string),
    like_count: integer, comment_count: integer,
  }),
  errors: [404],
  note: '互动计数与列表同口径，评论只计已通过的记录。图片说明按 images 的顺序排列。按发布回执查看原文时用匿名请求复核，不能沿用列表里的旧内容。',
});
add('POST /moments', { data: id, body: object(moment, ['content']), errors: [400], note: '默认 visibility 为 public。' });
add('PUT /moments/{id}', { data: id, body: object(moment, []), errors: [400, 404] });
add('DELETE /moments/{id}', { data: none, errors: [400, 404] });
add('POST /moments/{id}/like', { data: object({ id: integer, liked: boolean, like_count: integer }), errors: [400, 404, 429],
  note: '按访客 Cookie 切换点赞。切换操作不应自动重试。' });

add('GET /media', {
  params: query(pageQuery.extend({
    category: z.string().optional().describe('仅看此分类'), exclude_category: z.string().optional().describe('排除此分类'),
  })), data: array(ref('Media')), paginated: true,
});
add('POST /media/upload', {
  form: object({ file: { type: 'string', format: 'binary' }, folder: string }, ['file']),
  data: ref('Media'), errors: [400, 429],
  note: '使用 multipart/form-data。由客户端生成 boundary。保存 data.url，文件格式和大小上限以站点配置为准。',
});
add('POST /media/download-url', {
  body: object({ url: string, folder: string, name: string }, ['url']), data: ref('Media'), errors: [400],
});
add('DELETE /media/{id}', { data: none, errors: [400, 404] });
add('GET /search/keyword', {
  params: query(z.strictObject({ q:z.string().min(1).max(keywordLength).describe('非空关键词，按字面匹配标题与正文'),
    limit:z.int().min(1).max(queryLimit).optional().describe('最多返回条数，默认 5') })),
  data: object({ results: { ...array(object({
    ref:{ type:'string',pattern:publicRef.source },title:{ type:'string',maxLength:titleLength },
    path:{ type:'string',pattern:publicPath.source },
  })),maxItems:queryLimit } }),
  errors:[400,404,429,503], note:'需显式开启 PUBLIC_WEBMCP。仅匿名公开文章，按发布时间倒序。没有语义检索或付费降级。不可缓存。每个来源地址 10 分钟最多 60 次。',
});
add('GET /search', {
  params: query(z.object({ q: z.string().optional().describe('检索词，留空返回空列表'),
    limit: z.int().min(1).max(50).optional().describe('最多返回条数，默认 10') })),
  data: object({ results: array(minimalPost), total: integer, mode: { type: 'string', enum: ['keyword', 'semantic'] } }),
  errors: [429], note: '可能触发语义检索。total 是本次返回数量。只需关键词筛选时使用 GET /posts?search=…。',
});
add('GET /admin/bootstrap', {
  data: object({ stats: ref('DashboardStats'), recent_posts: array(ref('Post')),
    recent_comments: array(ref('Comment')), recent_moment_comments: array(object({ id: integer, content: string })) }),
  note: '四个区块并行读取。首页已有这些字段时不再并发请求 stats 与两份列表。',
});
add('GET /admin/header-counts', { data: object({ unread: integer, pending_comments: integer }) });
add('GET /admin/stats', { data: ref('DashboardStats') });
add('GET /admin/analytics/stats', {
  data: object({ total_rows: integer, bot_rows: integer, real_rows: integer, unique_visitors: integer, oldest_ts: integer }),
  note: '只统计当前保留的原始日志，不能作为全站历史总浏览量。',
});
add('POST /admin/analytics/purge', {
  params: query(z.object({
    bots: z.enum(['0', '1']).optional().describe('默认清理机器人记录，0 关闭'),
    duplicates: z.enum(['0', '1']).optional().describe('默认清理重复记录，0 关闭'),
    older_than_days: z.int().positive().optional().describe('另行清理超过指定天数的记录'),
  })), data: object({ bots_deleted: integer, duplicates_deleted: integer, aged_deleted: integer }),
  note: '操作不可撤销。不要用空请求做连通测试，不自动重试。',
});
add('GET /health', { data: object({ status: string, version: string, commit: string }) });
add('GET /system/status', {
  data: object({ status: string, time: { type: 'string', format: 'date-time' }, version: string,
    server: { type: 'object' }, database: { type: 'object' }, counts: { type: 'object' } }, ['status', 'time']),
  note: '匿名及普通账号仅取得 status 和 time。完整主机指标限管理员。监控优先使用 /health。',
});
add('GET /notifications', {
  params: query(pageQuery), data: array(object({ id: integer, title: string, content: string, is_read: boolean },
    ['id', 'title', 'content'])), paginated: true,
});
add('GET /notifications/unread-count', { data: object({ count: integer }) });
add('DELETE /notifications/{id}', { data: none, errors: [400, 404] });
add('POST /notifications/{id}/read', { data: none, errors: [400, 404] });
add('POST /notifications/read-all', { data: none });
const options = { type: 'object', additionalProperties: { type: 'string' } };
add('GET /options', { data: options, note: '仅前台展示需要的配置白名单。' });
add('GET /admin/options', { data: options, note: '包含管理端配置，author_review_enabled 是只读功能开关。不共用公开页面缓存，禁止原样写入客户端日志。' });
add('PUT /options', { body: options, data: none, note: '只提交变更的配置键。避免用公开读取结果覆盖管理端配置。' });

// The flexible record families share transport, not field names or public statuses.
const resourceFields: Record<(typeof contentResources)[number], Record<string, Schema>> = {
  albums: { slug: string, description: nullable('string'), sort_order: integer },
  books: { author_name: nullable('string'), isbn: nullable('string'), publisher: nullable('string') },
  games: { platform: nullable('string'), url: nullable('string') },
  goods: { brand: nullable('string'), purchase_url: nullable('string') },
  links: { name: string, url: string, description: nullable('string'), logo: nullable('string'), rss_url: nullable('string') },
  movies: { original_title: nullable('string'), director: nullable('string') },
  music: { artist: nullable('string'), album: nullable('string'), play_url: nullable('string') },
  playlists: { description: nullable('string'), is_default: nullable('boolean') },
  videos: { video_url: nullable('string'), embed_url: nullable('string') },
};
for (const name of contentResources) {
  const path = '/' + name;
  const fields = {
    ...resourceFields[name],
    ...(name === 'links' ? {} : { title: string, cover_url: nullable('string') }),
    status: name === 'links' ? nullable('integer') : nullable('string'),
  };
  const required = name === 'links' ? ['name', 'url'] : ['title'];
  const record = object({ id: integer, ...fields }, ['id', ...required]);
  const visibility = name === 'albums' ? 'public' : name === 'links' ? '1' : 'publish';
  const note = `匿名仅可访问 status 为 ${visibility} 的记录。这里只列常用字段。`;
  add('GET ' + path, {
    params: query(pageQuery.extend({
      limit: pageQuery.shape.per_page.describe('兼容参数，优先使用 per_page'),
      status: z.string().optional().describe('仅管理员可筛选状态'),
    })), data: array(record), paginated: true, note,
  });
  add('GET ' + path + '/{id}', {
    data: record, errors: [404], note,
    params: name === 'albums' ? [pathParam('id', '相册 ID 或别名')] : undefined,
  });
  add('POST ' + path, { body: object(fields, required), data: id, errors: [400] });
  add('PUT ' + path + '/{id}', { body: object(fields, []), data: id, errors: [400, 404] });
  add('DELETE ' + path + '/{id}', {
    data: name === 'links' ? object({ rss_subscription_deleted: integer, feed_items_deleted: integer }) : none,
    errors: [400, 404],
  });
}
for (const method of ['POST', 'DELETE']) {
  add(method + ' /playlists/{id}/songs', {
    body: object({ music_id: integer }), data: none, errors: [400, 404],
    note: '新增与移除都在 JSON 请求体中传 music_id，客户端需支持带请求体的 DELETE。',
  });
}
add('GET /public/albums', {
  params: query(pageQuery), data: array(object({ id: integer, title: string, slug: string, photo_count: nullable('integer') })),
  paginated: true,
});
add('GET /public/albums/{id}', {
  params: [pathParam('id', '公开相册 ID 或别名'), ...query(pageQuery)],
  data: object({ album: object({ id: integer, title: string }), photos: array(ref('Media')), total: integer, page: integer }),
  errors: [404], note: '照片和分页信息都在 data 内。',
});

export function defaultPathParam(path: string, name: string) {
  if (path.startsWith('/api/v1/music/proxy/')) {
    if (name === 'asset') return { ...pathParam(name, '资源类型'), schema: { type: 'string', enum: musicAssets } };
    if (name === 'platform') return { ...pathParam(name, '来源平台'), schema: { type: 'string', enum: [...musicSources, 'qq'] } };
    return pathParam(name, '来源平台中的资源 ID');
  }
  if (name === 'id' && path.startsWith('/api/v1/posts/')) return postId;
  if (name === 'mediaId') return pathParam(name, '媒体 ID', 1);
  if (name === 'id' && !/^\/api\/v1\/(?:plugins|themes|sync)\//.test(path)) return pathParam(name, '记录 ID', 1);
  return pathParam(name, { locale: '语言代码', filename: '文件名', uuid: '站点 UUID', id: '记录标识' }[name] || name);
}
