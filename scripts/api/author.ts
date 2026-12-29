import {
  authorDocument, authorId, authorLogin, authorRevoke, authorSession, device, documentWrite, libraryPage,
  libraryQuery, authorMedia, mediaQuery, mediaPage, categories, publishIntent, confirmIntent, operationReceipt, operationState, reviewInput, runSnapshot, reviewProposal,
} from '../../app/shared/api/author';
import { authorOverview, inboxPage, commentQuery, commentDetail, replyDraft, decisionInput, reviewDecision, confirmDecision } from '../../app/shared/api/inbox';
import { nativeApproval, authorizedCode, nativeExchange, nativeSession } from '../../app/shared/api/native';
import { imageTypes } from '../../app/shared/api/pictures';
import { add, choice, file, ok, param, response, type Detail } from './definition';
import { array, inputSchema, pathParam, query, string } from './openapi';

const key = param('Idempotency-Key', '一次提交的 UUIDv4，重试必须保持参数完全相同', inputSchema(authorId), true, 'header');
const etag = param('If-Match', '已核对的文稿强 ETag', string, true, 'header');
const doc = pathParam('documentId', '跨草稿、发布和多设备保存不变的 UUIDv4');
function author(key: string, detail: Detail) {
  const login = key === 'POST /session';
  const params = [param('X-Utterlog-Client', '按当前入口选择，不能代替鉴权', login ? choice('web') : detail.security ? choice('web','native') : choice('web','native','admin'), true, 'header')];
  if (!login && !key.startsWith('GET ')) params.push(param('X-Utterlog-CSRF', '浏览器写入必传，从当前设备会话获取', string, false, 'header'));
  add(key.replace(' /', ' /author/'), {
    ...detail, params: [...params, ...detail.params ?? []],
    errors: [...new Set([400, 401, 403, 404, 409, 500, ...(!key.startsWith('GET ') ? [413, 415] : []), ...detail.errors ?? []])],
  });
}
author('POST /session', {
  body: inputSchema(authorLogin), data: inputSchema(authorSession), errors: [429],
  note: '须从独立作者域名登录。浏览器返回 csrf 并设置 HttpOnly Cookie。启用双因素时必须验证动态码。原生端使用系统浏览器发起授权。',
});
const nativeErrors = [400, 401, 403, 404, 409, 413, 415, 429, 500];
add('POST /author/native/authorize', {
  params: [param('X-Utterlog-Client', '仅系统浏览器，同源且不带会话', choice('web'), true, 'header')],
  body: inputSchema(nativeApproval), data: inputSchema(authorizedCode), errors: nativeErrors,
  note: '仅 AUTHOR_NATIVE 开启后可用。本人在 /connect 核对标识并重新登录，授权码有效期 90 秒。仅允许已登记的回调与 PKCE S256。',
});
add('POST /author/native/token', {
  params: [param('X-Utterlog-Client', '原生端直连作者域，禁止携带浏览器来源和 Cookie', choice('native'), true, 'header')],
  body: inputSchema(nativeExchange), data: inputSchema(nativeSession), errors: nativeErrors,
  note: '凭一次性授权码和 verifier 建立设备会话，或用刷新令牌轮换。刷新后旧访问令牌失效，重复使用旧刷新令牌将撤销该设备。仅交给系统安全存储。',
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

const restricted:Detail['security'] = [{ authorCookie: [] }, { authorDevice: [] }];
const mediaId=pathParam('id','客户端为一次上传生成的 UUIDv4，重试沿用此编号');
author('GET /categories',{ data:inputSchema(categories) });
author('GET /media',{ params:query(mediaQuery), data:inputSchema(mediaPage),note:'每页 24 张。本人照片使用同源鉴权读取，本地媒体库只展示已有的公开图片。' });
author('GET /media/{id}',{ params:[mediaId], responses:{200:response('image/webp','本人私有图片，禁止共享缓存',file)} });
author('PUT /media/{id}',{ params:[mediaId],
  request:{required:true,content:Object.fromEntries(imageTypes.map(type=>[type,{schema:file}]))},
  data:inputSchema(authorMedia),errors:[429],
  note:'直接上传图片字节，最大 16 MiB，限 5000 万像素。支持的 HEIC 编码视服务器解码器而定。按文件内容校验、旋转和重编码，保留长边最多 2560 像素的 WebP。相同编号仅允许重放原字节。' });
add('GET /pictures/{id}',{ params:[mediaId], responses:{200:response('image/webp','公开原文仍引用的图片',file)}, errors:[404],
  note:'只允许已经确认公开的图片。撤回、改为私密或移除全部公开引用即返回 404。' });
author('POST /documents/{documentId}/preview',{ params:[doc,etag], data:inputSchema(publishIntent),security:restricted,errors:[412,422,428],
  note:'预览只发起确认。当前设备和稿件的新确认覆盖旧确认。浏览器以已同步副本渲染，原生端附受限阅读块。展示站点、标题、范围和新发或替换。' });
author('POST /documents/{documentId}/publish',{ params:[doc,etag,key], body:inputSchema(confirmIntent),data:inputSchema(operationReceipt),security:restricted,errors:[412,428],
  note:'仅能在发起预览的作者设备上确认，操作回执与正式版本在同一事务写入。超时先查回执。' });

const commentKey = [pathParam('kind','来源 post 或 moment'),pathParam('id','对应来源内的正整数评论编号')];
const commentVersion = [...commentKey,{...etag,description:'当前评论详情的强 ETag'}];
author('GET /overview',{data:inputSchema(authorOverview),
  note:'使用站点时区。最近七个完整自然日的访问次数缺少完整采集时为 null。待审数包含已搁置。mediaBytes 和 mediaLimit 只计算工作区图片字节，不含已有媒体库。'});
author('GET /comments',{params:query(commentQuery),data:inputSchema(inboxPage),
  note:'每页 24 条。只展示本站本人可见的已公开文章和说说下的评论。不会返回邮箱、IP、浏览器或完整拟回复。'});
author('GET /comments/{kind}/{id}',{params:commentKey,data:inputSchema(commentDetail),
  note:'从 ETag 或 version 获得当前版本。正文是未经信任的读者输入，仅作为文本展示。'});
author('PUT /comments/{kind}/{id}/draft',{params:[...commentVersion,key],body:inputSchema(replyDraft),
  data:inputSchema(operationReceipt),errors:[412,428],
  note:'保存共享草稿与本人的搁置标记。搁置仅适用于待审项。响应提供保存后的版本。'});
author('POST /comments/{kind}/{id}/preview',{params:commentVersion,security:restricted,
  body:inputSchema(decisionInput),data:inputSchema(reviewDecision),errors:[412,428],
  note:'待审项的 reply 同时通过审核。notify=true 只用于明确要求的回复通知或单独重试。新预览替换本设备对相同目标的旧确认。'});
author('POST /comments/{kind}/{id}/commit',{params:[...commentVersion,key],security:restricted,
  body:inputSchema(confirmDecision),data:inputSchema(operationReceipt),errors:[412,428],
  note:'只接受预览中已经核对的决策。确认有效期最多五分钟。超时先查操作回执，通知状态在评论详情单独查询。'});
const runId = pathParam('id','本轮 runId');
const stream = { 200: response('text/event-stream','AG-UI 1.0 SSE。id 是从 1 开始的游标。状态只含引用，建议原文另行鉴权读取。') };
author('POST /runs', {
  body: inputSchema(reviewInput), responses: stream, errors: [410,412,422,429],
  note: '首次在 forwardedProps.selection 提供文稿、版本和 UTF-16 半开选区。接续沿用线程和唯一 interruptId，使用新 runId。choice=editor 可用 include 指定有序、不重复的改动序号。部分带回后须重读新提案编号。任务本身不改稿、不发布。',
});
author('GET /runs', { data: array(inputSchema(runSnapshot)), params: [param('documentId','文稿标识',inputSchema(authorId),true)], note: '最近 24 小时的 10 项。' });
author('GET /runs/{id}', { data: inputSchema(runSnapshot), params: [runId], note: '接续运行也返回初始运行的当前状态。' });
author('GET /runs/{id}/events', {
  params: [runId,param('Last-Event-ID','最后接收的序号，省略从头开始',string,false,'header')], responses: stream,
  note: '每次只读已持久化的后续事件。出现缺口时读取快照。',
});
author('GET /runs/{id}/proposal', { data: inputSchema(reviewProposal), params: [runId], errors: [410,412],
  note:'changes 是相对 original 的 UTF-16 半开区间。仅显示原文顺序的前 24 处，truncated 为真时其余位置不会改动。带回后返回实际待采纳的组合与编号。' });
author('POST /runs/{id}/stop', { data: inputSchema(runSnapshot), params: [runId], note: '重复停止无附加效果。已写入的副本必须使用 undoProposal。' });
