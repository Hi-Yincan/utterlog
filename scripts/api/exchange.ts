import { add, choice, fields, file, id, loose, multipart, none, ok, param, response } from './definition';
import { array, boolean, integer, jsonBody, object, string } from './openapi';
import { syncPlatforms } from '../../app/shared/api/domains';

const secret = { ...string, writeOnly: true };
const credentials = { site_uuid: string, token: secret };
const importPosts = object({ posts: array(loose(fields(['slug', 'title', 'content', 'excerpt', 'status']))) });
const imported = object({ imported: integer, posts: integer, pages: integer, comments: integer, skipped: boolean, message: string }, ['imported']);
add('POST /import/wordpress', {
  request: { required: true, content: { 'multipart/form-data': { schema: object({ file }) }, 'application/json': { schema: importPosts } } },
  data: imported, errors: [400], note: '表单提交 WXR XML 文件，或提交 JSON 文章列表。请在测试库预演重复 slug 的处理。',
});
add('POST /import/typecho', {
  body: importPosts, data: imported, errors: [400], note: '导入 JSON 文章。旧直连流程可能返回 skipped，请检查实际导入数。',
});
const task = object({ job_id: string, site_uuid: string, status: string, stage: string, media_total: integer,
  media_done: integer, posts_rewritten: integer, started_at: { type: ['string', 'integer'] },
  finished_at: { type: ['string', 'integer', 'null'] } }, ['job_id', 'site_uuid']);
const jobErrors = [400, 401, 403, 404];
const headers = [param('X-Sync-Site-UUID', '来源站点标识', string, false, 'header'), param('X-Sync-Token', '同步凭据', secret, false, 'header')];
for (const platform of syncPlatforms) {
  const admin = '/admin/sync/' + platform;
  const root = '/sync/' + platform;
  add('GET ' + admin + '/sites', {
    data: object({ sites: array(object({ site_uuid: string, label: string, source_url: string, disabled: boolean,
      platform: string, recent_jobs: integer }, ['site_uuid', 'platform'])) }),
  });
  add('POST ' + admin + '/sites', {
    request: jsonBody(loose({ label: string, site_uuid: string, source_url: string }), false),
    data: object({ site_uuid: string, token: string, label: string, platform: string, note: string }),
    note: '新凭据只在响应中提供一次，不得记录正文。', errors: [400, 409],
  });
  add('DELETE ' + admin + '/sites/{uuid}', { data: object({ deleted: string }), errors: [400, 404] });
  add('GET ' + admin + '/jobs', {
    params: [param('limit', '默认 20 条，最多 200 条', { ...integer, minimum: 1, maximum: 200 })],
    data: object({ jobs: array(task) }),
  });
  add('POST ' + root + '/ping', {
    body: object(credentials), data: object({ ok: boolean, app: string, site_uuid: string, label: string,
      source_url: string, server_time: integer }, ['ok', 'site_uuid', 'server_time']), errors: [401],
  });
  add('POST ' + root + '/start', {
    body: object({ ...credentials, manifest: loose({ source_url: string }) }, ['site_uuid', 'token']),
    data: object({ job_id: string, started_at: integer }), errors: [400, 401],
  });
  add('POST ' + root + '/batch', {
    body: object({ ...credentials, job_id: string, resource: string, batch_no: { ...integer, minimum: 1 }, items: array({ type: 'object' }) }),
    data: { oneOf: [object({ duplicate: boolean, items_received: integer }), object({ imported: integer, resource: string, batch_no: integer })] },
    errors: [...jobErrors, 500], note: '按任务、资源、批次号判断重复，条目格式随来源资源变化。不能把重复响应计入新增数。',
  });
  add('POST ' + root + '/finish', {
    body: object({ ...credentials, job_id: string, summary: { type: 'object' } }, ['site_uuid', 'token', 'job_id']),
    data: object({ job_id: string, status: string, stage: string, next_stage: string, hint: string }), errors: jobErrors,
    note: '返回 processing 后仍有后处理工作，请轮询对应任务。',
  });
  add('POST ' + root + '/rollback', {
    body: object({ ...credentials, confirm: string }),
    data: object({ rolled_back: boolean, site_uuid: string, rows_removed: { type: 'object', additionalProperties: integer } }),
    errors: [400, 401], note: '按整个来源站点删除已同步数据。confirm 要匹配站点 UUID，操作范围可能跨多个任务。',
  });
  for (const method of ['GET', 'POST']) {
    add(method + ' ' + root + '/job/{id}/status', {
      params: headers, data: task, errors: [401, 403, 404],
      ...(method === 'POST' ? { request: jsonBody(object(credentials), false) } : {}),
      note: '必须提供站点标识和同步凭据，优先使用两项请求头。POST 可在 JSON 中提交。旧版查询参数有日志泄露风险，应避免使用。',
    });
  }
}

add('GET /notifications/stream', {
  responses: { 200: response('text/event-stream', '连接建立与心跳注释') }, errors: [401],
  note: '现有 EventSource 传入 token 查询参数，会话失效时断开。只发送连接提示和心跳，通知列表另查。',
});
add('POST /telegram/get-chat-id', {
  request: jsonBody(loose({ bot_token: secret }), false),
  data: object({ chats: array(object({ id: { type: ['string', 'integer'] }, title: string, type: string })), hint: string }), errors: [400],
});
add('POST /telegram/setup-webhook', { data: object({ ok: boolean, message: string, url: string }), errors: [400, 502] });
add('POST /telegram/test', { request: jsonBody(loose({ bot_token: secret, chat_id: { type: ['integer', 'string'] } }), false),
  data: object({ sent: boolean }), errors: [400, 502], note: '发送真实测试通知。' });
add('POST /telegram/webhook', {
  params: [param('X-Telegram-Bot-Api-Secret-Token', 'Webhook 验证凭据', secret, true, 'header')],
  body: loose({ update_id: integer, message: { type: 'object' }, callback_query: { type: 'object' } }),
  data: none, errors: [403, 503],
});
add('POST /wechat/inbound', {
  params: [param('X-Wechat-Token', '微信网关凭据', secret, true, 'header')],
  body: object({ ...fields(['id', 'from', 'fromName', 'roomId', 'roomName', 'text', 'imageUrl', 'filename', 'replyTo']),
    type: choice('text', 'image', 'file', 'other'), timestamp: integer }, ['from']),
  data: object({ ok: boolean, ignored: boolean, reason: string }, ['ok']), errors: [400, 403, 500, 503],
});
add('GET /wechat/status', { data: object({ ok: boolean, loggedIn: boolean, wxid: string, puppet: string, error: string }, ['ok']) });
add('POST /wechat/test', { data: object({ sent: boolean }), errors: [400, 502], note: '向已配置的收件人发送真实测试消息。' });
