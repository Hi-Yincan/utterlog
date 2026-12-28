import { add, choice, html, id, none, param } from './definition';
import { array, boolean, integer, object, ref, string } from './openapi';

add('GET /captcha/challenge', {
  data: object({ enabled: boolean, mode: choice('off', 'image', 'pow'), challenge: string, difficulty: integer, expires: integer }, ['enabled', 'mode']),
  errors: [429, 503], note: '按 mode 选择评论验证流程。只有 pow 返回 challenge、difficulty 和过期时间。',
});
add('GET /captcha/image', {
  data: object({ id: string, image: string }), errors: [400, 429, 503], note: '仅图形验证模式可用。image 为图像 Data URL。',
});
add('POST /passport/identify', {
  body: object({ token: string }), data: object({ identified: boolean, utterlog_id: string, nickname: string,
    avatar: string, email: string, email_hash: string, site_url: string }), errors: [400, 401],
});

const snippet = object({ id: integer, title: string, slug: string, display_id: integer }, ['id', 'title']);
const neighbour = { anyOf: [snippet, none] };
add('GET /posts/{id}/navigation', {
  data: object({ prev: neighbour, next: neighbour, related: array(snippet), random: array(snippet), popular: array(snippet),
    category: array(snippet), feeds: array({ type: 'object' }) }),
});
add('GET /posts/{id}/on-this-day', { data: object({ date: string, posts: array(snippet) }) });
add('GET /posts/{id}/comments', {
  data: array(ref('Comment')), note: '按时间升序返回公开文章下的已审核评论。此入口始终隐藏私密评论正文。需要分页请使用 GET /comments。',
});
const visitor = { author_name: string, author_email: string, author_url: string };
const content = { type: 'string', minLength: 5, maxLength: 20000 };
add('POST /comments', {
  params: [param('X-Utterlog-Passport', '可选的外部身份凭据', string, false, 'header')],
  body: object({ ...visitor, post_id: integer, parent_id: integer, content, is_private: boolean,
    visitor_id: string, client_hints: string, captcha_challenge: string, captcha_nonce: { type: ['string', 'integer'] },
    captcha_id: string, captcha_code: string }, ['post_id', 'content']),
  data: object({ id: integer, status: string }), errors: [400, 404, 429], security: [{}, { bearerAuth: [] }],
  note: '是否必填邮箱、是否验证按站点设置决定。保留响应中的 HttpOnly Cookie 以便后续编辑。成功提交可能仍待审核。',
});
add('PUT /comments/{id}/edit', {
  body: object({ content }), data: id, errors: [400, 403, 404, 413, 429],
  note: '由服务端签发的对应评论 Cookie 校验归属，限编辑窗口内，请求体最多 8 KiB。',
});
add('POST /comments/{id}/like', {
  data: object({ id: integer, liked: boolean, like_count: integer }), errors: [400, 404, 429],
  note: '按访客 Cookie 切换点赞与取消。重复提交可能撤销前一次操作。',
});
add('GET /moments/{id}/comments', {
  data: array(object({ id: integer, author_name: string, content: string, created_at: integer, is_admin: boolean }, ['id', 'content'])),
  errors: [400], note: '仅公开说说下已审核评论，最多 200 条。',
});
add('POST /moments/{id}/comments', {
  body: object({ ...visitor, content: { type: 'string', minLength: 1, maxLength: 1000 } }, ['author_name', 'content']),
  data: object({ id: integer, is_admin: boolean, status: string }), errors: [400, 404, 413, 429], security: [{}, { bearerAuth: [] }],
  note: '请求体最大 8 KiB。管理员身份由会话确定。',
});
const approval = { c: integer, a: choice('approve', 'spam'), e: integer, t: string };
const moderation = { 200: html('审核页'), 400: html('链接无效或已过期'), 404: html('评论不存在') };
add('GET /comments/moderate', {
  params: Object.entries(approval).map(([name, schema]) => param(name, '保留邮件链接中的原值', schema, true)),
  responses: moderation, note: '只显示确认页，不能作为执行审核的请求。',
});
add('POST /comments/moderate', {
  request: { required: false, content: { 'application/x-www-form-urlencoded': { schema: object(approval) } } },
  responses: { ...moderation, 500: html('更新失败') }, note: '提交确认页表单，也可沿用邮件查询参数。请勿记录带凭据的 URL。',
});
add('GET /unsubscribe/comment-reply', {
  params: [param('e', '邮件中的地址参数', string, true), param('t', '链接凭据', string, true)],
  responses: { 200: html('已退订'), 400: html('链接无效') }, note: '此历史 GET 具有写入效果，禁止自动预取。',
});
