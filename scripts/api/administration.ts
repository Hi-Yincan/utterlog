import { add, choice, fields, file, id, loose, none, ok, param, raw, response, textList } from './definition';
import { array, boolean, integer, jsonBody, object, string, success } from './openapi';

const secret = { ...string, writeOnly: true };
add('OPTIONS /api/revalidate', { responses: { 204: { description: '预检成功，无正文' } } });
add('POST /api/revalidate', {
  request: jsonBody(loose({ paths: textList, tags: textList }), false),
  responses: { 200: raw(object({ success: boolean, message: string, paths: textList, tags: textList,
    cleared_ephemeral: integer, revalidated: boolean })) },
  note: '独立缓存协议。paths 由原逻辑回显，tags 中已识别的标签清理相应临时数据，不保证刷新反向代理。',
});
add('POST /options/test-credential', {
  body: object({ field: string, value: secret }, ['field']), data: object({ ok: boolean, message: string, detail: string }, ['ok', 'message']),
  errors: [400], note: '仅支持已注册的服务。省略 value 时测试已保存配置，核对 data.ok。',
});
add('POST /options/test-email', {
  request: jsonBody(loose({ to: string }), false), data: object({ sent: boolean, message: string, to: string }),
  errors: [400], note: '会真实发送测试邮件，缺省取管理员邮箱或当前账号邮箱。',
});

const extension = { id: string, kind: string, builtin: boolean, enabled: boolean };
add('GET /themes', { data: object({ themes: array(object({ ...extension, supported: boolean })), active: string, azure_accent: string }) });
add('GET /plugins', { data: object({ plugins: array(object(extension)), active: textList }) });
for (const type of ['themes', 'plugins']) {
  add('POST /' + type + '/upload', {
    form: object({ file }), data: object({ id: string }), errors: [400, 409], note: '上传 ZIP 包，先审核来源和内容。',
  });
  add('DELETE /' + type + '/{id}', { data: object({ id: string, deleted: boolean }), errors: [400, 404] });
}
for (const action of ['activate', 'deactivate']) {
  add('POST /plugins/{id}/' + action, { data: object({ id: string, active: boolean, active_plugins: textList }), errors: [400, 404] });
}
add('POST /themes/{id}/activate', {
  request: jsonBody(loose({ accent: string, azure_accent: string }), false),
  data: object({ id: string, active: boolean, azure_accent: string }), errors: [400, 404],
});

const refresh = [param('refresh', '1 表示立即检查', choice('1', '0'))];
const versions = {
  current: object({ version: string, runtime: string, runtime_upgrade_supported: boolean, runtime_upgrade_reason: string,
    commit: string, built_at: string }, ['version', 'commit']),
  latest: { anyOf: [none, object({ version: string, name: string, body: string, url: string, published_at: string, prerelease: boolean })] },
};
add('GET /admin/system/version', { params: refresh, data: object({ ...versions, update_available: boolean, checked_at: string }) });
add('GET /system/update-check', { data: object({ ...versions, has_update: boolean }) });
add('GET /admin/system/releases', {
  params: refresh, data: object({ releases: array(loose({ tag_name: string, name: string, body: string, published_at: string })), error: string }),
  note: '读取失败时也可能返回 HTTP 200，检查 data.error。',
});
add('POST /admin/system/upgrade', {
  data: object({ started: boolean, message: string, log_path: string, hint: string }, ['started']), errors: [409],
  note: '仅支持已配置的系统服务。会更新代码、重新构建并重启，结果查询 upgrade/status。超时后禁止直接重试。',
});
add('GET /admin/system/upgrade/status', {
  data: object({ running: boolean, finished: boolean, success: boolean, message: string, started_at: string, log_tail: string }),
});
add('POST /admin/system/clear-cache', { data: object({ cleared: integer, note: string }) });
add('POST /admin/system/clear-rss-cache', { data: object({ cleared_items: integer, note: string }) });
add('POST /admin/system/rebuild-stats', { data: object(fields(['meta_count_updated', 'comment_count_updated', 'word_count_updated'], integer)) });
add('POST /admin/system/cleanup-database', {
  data: object(fields(['total', 'media_missing_files', 'album_covers_cleared', 'album_links_reset', 'album_counts_rebuilt',
    'relationships_deleted', 'meta_counts_rebuilt', 'post_meta_deleted', 'comments_deleted', 'comment_parents_reset',
    'comment_counts_rebuilt', 'footprints_deleted', 'footprint_counts_rebuilt'], integer)),
  note: '会清理记录并重算计数，执行前确认备份。返回各类受影响的行数。',
});

const archive = { filename: string, size: integer, created: string, url: string };
add('GET /backup/stats', { data: object({ db_size: string, uploads_size: string, uploads_bytes: integer, content_size: string,
  content_bytes: integer, backup_count: integer, media_driver: string, uploads_included: boolean }) });
add('GET /backup/list', { data: array(object(archive)), note: '按文件修改时间由新到旧排列，下载地址仍需授权。' });
add('POST /backup/create', {
  data: object({ ...archive, path: string, destination: string, uploads_included: boolean, deleted_old_backups: integer }),
  errors: [409, 500], note: '按站点设置存储备份并执行保留策略。',
});
add('GET /backup/download/{filename}', { responses: { 200: response('application/zip', '备份压缩包', file) }, errors: [400, 404] });
add('DELETE /backup/{filename}', { data: none, errors: [400, 404] });
add('POST /backup/import', {
  form: object({ file }), data: object({ restored: boolean, db_restored: boolean, files: integer, emptied_tables: textList }),
  errors: [400, 409, 500], note: '执行恢复，会覆盖相应数据和文件。仅在隔离环境测试，禁止自动重试。',
});

const state = { installed: boolean, pending_finish: boolean, db_ok: boolean };
add('GET /setup/status', { data: object({ ...state, app_url: string, defaults: { type: 'object' } }) });
add('POST /setup/test-db', {
  body: loose({ host: string, port: { type: ['integer', 'string'] }, database: string, username: string, password: secret }),
  data: object({ ok: boolean, version: { type: ['string', 'integer'] }, deployment: string, address: string, server_addr: string,
    has_utterlog_tables: boolean }), errors: [400], note: '创建管理员后锁定。配置项可按兼容的 db_* 名称传入。',
});
add('POST /setup/save', { data: object({ saved: boolean, restart_required: boolean, note: string }),
  errors: [400], note: '保留安装向导流程，运行配置仍从环境读取。' });
add('GET /install/status', {
  data: object({ ...state, schema_ok: boolean, bun: boolean, version: string, checks: object({ database: boolean, schema: boolean, admin_count: integer }) }),
});
add('POST /install/create-admin', {
  body: object({ username: string, email: string, password: { ...secret, minLength: 8 }, nickname: string }, ['username', 'email', 'password']),
  data: object({ id: integer, already_created: boolean, install_token: string }, ['install_token']), errors: [400, 401],
  note: '仅首次安装或继续未完成的安装，临时凭据只用于收尾。',
});
add('POST /install/finish', {
  params: [param('X-Install-Token', '安装凭据，也可在请求体中提交', string, false, 'header')],
  request: jsonBody(loose({ install_token: secret, site_title: string, site_url: string, site_description: string, description: string }), false),
  data: object({ installed: boolean }), errors: [400], note: '需要有效安装凭据。完成后无法再次执行。',
});
const csp = { schema: object({ 'csp-report': loose(fields(['blocked-uri', 'document-uri', 'effective-directive'])) }, []) };
add('POST /csp-report', {
  request: { required: true, content: { 'application/csp-report': csp, 'application/json': csp } },
  responses: { 204: { description: '接收报告，无正文' } }, errors: [429],
});
