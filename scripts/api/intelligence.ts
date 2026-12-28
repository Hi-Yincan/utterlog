import { add, choice, fields, id, loose, none, number, ok, paging, param, textList } from './definition';
import { array, boolean, integer, jsonBody, nullable, object, string } from './openapi';

const counts = fields(['pending', 'approved', 'rejected', 'error'], integer);
const review = object({ id: integer, post_id: integer, comment_id: integer, post_title: string, comment_text: string,
  comment_author: string, ai_reply: nullable('string'), status: string, error_msg: nullable('string') }, ['id', 'status']);
add('GET /admin/ai-comments', {
  params: [param('status', '队列状态'), param('limit', '上限，默认 50', { ...integer, minimum: 1, maximum: 500 })],
  data: object({ items: array(review), stats: object(counts) }),
});
add('POST /admin/ai-comments/{id}/approve', {
  request: jsonBody(loose({ content: string }), false), data: id, errors: [400, 404],
  note: '使用队列 ID。提交后会发布回复，可附带人工校订的内容。',
});
add('POST /admin/ai-comments/{id}/reject', { data: id, errors: [400] });
add('POST /admin/ai-comments/{id}/regenerate', { data: object({ id: integer, reply: string }), errors: [400, 404, 500] });
add('DELETE /admin/ai-comments/{id}', { data: id, errors: [400] });

const map = { type: 'object', additionalProperties: true };
const provider = { id: integer, name: string, slug: string, type: choice('text', 'embedding', 'image'), endpoint: string,
  model: string, temperature: { type: ['number', 'string'] }, max_tokens: integer, timeout: integer, is_active: boolean,
  is_default: boolean, sort_order: integer };
const secret = { ...string, writeOnly: true };
add('GET /ai/providers', {
  data: object({ providers: array(loose(provider)), presets: map, purposes: array({}), prompt_defaults: map }),
  note: '既有管理表单需要完整提供方配置，响应可能包含凭据。禁止转发给模型、写进日志或共享缓存。',
});
add('POST /ai/providers', {
  body: object({ ...provider, api_key: secret, extra: map }, ['name', 'endpoint', 'model']), data: id, errors: [400],
  note: '提供已有 id 时更新，未提供时创建。按完整表单提交。',
});
add('DELETE /ai/providers/{id}', { data: none });
add('POST /ai/test', {
  body: object({ endpoint: string, model: string, type: provider.type, api_key: secret }, ['endpoint', 'model', 'api_key']),
  data: object({ ok: boolean, content: string, model: string }), errors: [400],
  note: '图片服务做本地配置检查。文本和嵌入服务可能产生外部调用。',
});
add('GET /ai/logs', {
  params: [...paging, param('limit', '兼容 per_page', integer)],
  data: array(loose({ action: string, model: string, total_tokens: integer })), paginated: true,
  note: '历史分页例外，空结果的 total_pages 可能为 0。',
});
const usage = { count: integer, tokens: integer };
add('GET /ai/stats', {
  data: object({ totals: object({ total_calls: integer, total_tokens: integer }),
    by_action: array(object({ action: string, ...usage })), by_model: array(object({ model: string, ...usage })) }),
});
const image = { url: string, media_id: integer, provider: string, model: string, size: integer, mime: string, driver: string };
add('POST /ai/generate-image', { body: object({ prompt: string, size: string }, ['prompt']), data: object(image), errors: [400, 500] });
add('POST /ai/cover', { body: object({ title: string, excerpt: string, content: string }, ['title']),
  data: object({ ...image, prompt: string }), errors: [400, 500] });
add('POST /ai/slug', { body: object({ title: string }), data: object({ slug: string }), errors: [400], note: '兼容 text 别名。' });
add('POST /ai/summary', {
  body: object({ title: string, content: string, excerpt: string }, ['content']),
  data: object({ summary: string }), errors: [400], note: 'content 兼容 text 别名，取前 12000 个 UTF-16 代码单元。',
});
add('POST /ai/tags', { body: loose({ title: string, content: string, tags_count: integer }),
  data: object({ tags: textList }), note: '正文取前 8000 个 UTF-16 代码单元，返回最多 12 个候选。' });
add('POST /ai/format', { body: object({ content: string }), data: object({ content: string }) });
add('POST /ai/query', {
  body: object({ query: string }), data: object({ columns: textList, rows: array(map), count: integer, sql: string }),
  errors: [400], note: '还需单独开启数据库查询权限并通过服务端检查。这是既有管理功能，不能作为通用 Agent 工具。',
});
const batch = object({ type: string, total: integer, done: integer, failed: integer, running: boolean, started_at: integer });
const type = [param('type', '任务类型，默认 questions', choice('summary', 'questions', 'all'))];
for (const action of ['all', 'questions', 'summary']) {
  add('POST /ai/batch-' + action, { data: batch, errors: [400], note: '可能产生持续费用，已有同类任务时返回当前进度。' });
}
add('GET /ai/batch-status', { params: type, data: batch });
add('POST /ai/batch-stop', { params: type, data: object({ stopped: boolean, type: string, note: string }, ['stopped']) });
add('POST /ai/batch-delete', {
  request: jsonBody(object({ fields: array(choice('summary', 'questions', 'ai_summary', 'ai_questions')) }), false),
  data: object({ updated: integer, wiped_summary: boolean, wiped_questions: boolean }), errors: [400],
  note: '高风险。明确列出要清理的字段。旧客户端未传 fields 或传空数组时，将清空已发布文章的两类数据。',
});
