import {
  authorDocument, authorId, authorLogin, authorRevoke, authorSession, device, documentWrite, libraryPage,
  libraryQuery, operationReceipt, operationState, reviewInput, runSnapshot, reviewProposal,
} from '../../app/shared/api/author';
import { add, choice, ok, param, response, type Detail } from './definition';
import { array, inputSchema, pathParam, query, string } from './openapi';

const key = param('Idempotency-Key', '一次提交的 UUIDv4，重试必须保持参数完全相同', inputSchema(authorId), true, 'header');
const etag = param('If-Match', '已核对的文稿强 ETag', string, true, 'header');
const doc = pathParam('documentId', '跨草稿、发布和多设备保存不变的 UUIDv4');
function author(key: string, detail: Detail) {
  const login = key === 'POST /session';
  const params = [param('X-Utterlog-Client', '按当前入口选择，不能代替鉴权', login ? choice('web','native') : choice('web','native','admin'), true, 'header')];
  if (!login && !key.startsWith('GET ')) params.push(param('X-Utterlog-CSRF', '浏览器写入必传，从当前设备会话获取', string, false, 'header'));
  add(key.replace(' /', ' /author/'), {
    ...detail, params: [...params, ...detail.params ?? []],
    errors: [...new Set([400, 401, 403, 404, 409, 500, ...(!key.startsWith('GET ') ? [413, 415] : []), ...detail.errors ?? []])],
  });
}
author('POST /session', {
  body: inputSchema(authorLogin), data: inputSchema(authorSession), errors: [429],
  note: '须使用独立作者域名。浏览器仅返回 csrf 并设置 HttpOnly Cookie。原生端仅本次返回设备令牌，请交给系统安全存储。启用双因素时必须验证动态码。',
});
author('GET /session', { data: inputSchema(authorSession) });
author('DELETE /session', { data: ok, security: [{ authorCookie: [] }, { authorDevice: [] }], note: '只结束本设备，不影响其他设备和完整后台。' });
author('GET /devices', { data: array(inputSchema(device)) });
author('POST /devices/{id}/revoke', { body: inputSchema(authorRevoke), data: ok, errors: [429], params: [pathParam('id','目标设备 ID')] });
author('GET /operations/{key}', { data: inputSchema(operationState), params: [pathParam('key', '提交时使用的业务键')], note: '未查到表示结果待核对，不自动重放。' });
author('GET /documents', { params: query(libraryQuery), data: inputSchema(libraryPage), note: '每页 24 项，more 指示下一页。未发布修改可以在草稿和原文视图中分别定位。' });
author('GET /documents/{documentId}', { params: [doc], data: inputSchema(authorDocument), note: '文稿版本在 ETag 响应头中返回。核对 source 和 conflict 后再写入。' });
author('PUT /documents/{documentId}', {
  params: [doc, key, { ...etag, required: false }, param('If-None-Match', '创建或首次关联使用 *，与 If-Match 二选一', choice('*'), false, 'header')],
  body: inputSchema(documentWrite), data: inputSchema(operationReceipt), errors: [412,428],
  note: '保存不发布。已有关联返回最早的 documentId。响应含 ETag，幂等重放带 Idempotency-Replayed。重新载入需明确放弃修改并提供原文当前 version。',
});

const runId = pathParam('id','本轮 runId');
const stream = { 200: response('text/event-stream','AG-UI 1.0 SSE。id 是从 1 开始的游标。状态只含引用，建议原文另行鉴权读取。') };
author('POST /runs', {
  body: inputSchema(reviewInput), responses: stream, errors: [410,412,422,429],
  note: '首次在 forwardedProps.selection 提供文稿、版本和 UTF-16 半开选区。接续使用同线程和新 runId，提交唯一 interruptId。只记录选择，无权应用、发布或执行任意工具。',
});
author('GET /runs', { data: array(inputSchema(runSnapshot)), params: [param('documentId','文稿标识',inputSchema(authorId),true)], note: '最近 24 小时的 10 项。' });
author('GET /runs/{id}', { data: inputSchema(runSnapshot), params: [runId], note: '接续运行也返回初始运行的当前状态。' });
author('GET /runs/{id}/events', {
  params: [runId,param('Last-Event-ID','最后接收的序号，省略从头开始',string,false,'header')], responses: stream,
  note: '每次只读已持久化的后续事件。出现缺口时读取快照。',
});
author('GET /runs/{id}/proposal', { data: inputSchema(reviewProposal), params: [runId], errors: [410,412] });
author('POST /runs/{id}/stop', { data: inputSchema(runSnapshot), params: [runId], note: '重复停止无附加效果。已写入的副本必须使用 undoProposal。' });
