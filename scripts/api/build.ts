import { accessLabels, registry, type Access, type Definition } from './registry';
import { internalSchemas, defaultPathParam } from './details';
import './discussion';
import './author';
import './intelligence';
import './exchange';
import './administration';
import './reporting';
import './library';
import { details, type Detail } from './definition';
import { jsonBody, jsonResponse, ref, success, type Parameters, type Schema } from './openapi';
import { readingDocument } from './reading';
import { signature, type Handler, type Endpoint } from './surface';

type Responses = Record<string, Schema>;
const statuses: Record<number, string> = {
  400: '参数或状态不合法', 401: '会话或凭据无效', 403: '无操作权限', 404: '资源不存在或不可见',
  412: '文稿、选区或原文版本不符', 428: '缺少版本条件',
  409: '当前状态冲突', 413: '请求体过大', 429: '操作过于频繁', 405: '方法不支持', 408: '请求超时', 410: '链接已失效', 415: '媒体格式不支持', 422: '内容不符合要求',
  500: '服务器错误', 502: '上游异常', 504: '上游超时', 503: '暂时不可用',
};
const errorResponses = Object.fromEntries(Object.entries(statuses).map(([code, text]) =>
  ['Error' + code, jsonResponse(text, ref('ApiError'))]));

const accessNotes: Partial<Record<Access, string>> = {
  device: '仅作者源的设备会话可执行，浏览器写入需要同源和 CSRF 头。完整后台令牌无效。',
  author: '作者源只接收浏览器专用 Cookie 或设备令牌，浏览器写入还需要同源及 CSRF 头。站点源的后台本人可用管理令牌访问共享操作。',
  admin: '需要管理员访问令牌。',
  account: '需要本人的访问令牌。',
  mixed: '匿名可用。管理员的可见范围或返回字段有差异。',
  setup: '仅用于安装流程，先核对安装状态与安装凭据。',
  sync: '使用来源站凭证校验同步范围，不能用后台登录代替。',
  stream: '使用会话令牌建立事件流，禁止将完整网址写入日志。',
  link: '需要有效邮件链接。',
  hook: '由外部服务回调，按对应协议核验凭证。',
  owner: '凭提交时签发的留言编辑凭证操作。',
  passport: '验证外部身份凭证。',
  challenge: '需要该流程签发的临时凭据。',
};
function security(access: Access) {
  if (access === 'device') return [{ authorCookie: [] }, { authorDevice: [] }];
  if (access === 'author') return [{ authorCookie: [] }, { authorDevice: [] }, { bearerAuth: [] }];
  if (access === 'admin' || access === 'account') return [{ bearerAuth: [] }];
  if (access === 'mixed') return [{}, { bearerAuth: [] }];
  if (access === 'stream') return [{ streamToken: [] }];
  // Other credentials are body- or flow-specific. Do not imply a reusable Bearer token.
  return [];
}

function resolveParams(path: string, fields: Parameters): Parameters {
  const names = [...path.matchAll(/\{(\w+)\}/g)].map(m => m[1]!);
  const pathParams = names.map(name => fields.find(p => p.in === 'path' && p.name === name) ?? defaultPathParam(path, name));
  const all = [...pathParams, ...fields.filter(p => p.in !== 'path')];
  if (new Set(all.map(p => p.in + '/' + p.name)).size !== all.length ||
      fields.some(p => p.in === 'path' && !names.includes(p.name))) {
    throw new Error(`路径参数错误 ${path}`);
  }
  return all;
}

function operationId(route: Handler) {
  const suffix = route.path.replace(/^\/api(?:\/v1)?\//, '').replace(/\{(\w+)\}/g, 'by-$1')
    .split(/[/-]/).map(word => word[0]!.toUpperCase() + word.slice(1)).join('');
  return route.method.toLowerCase() + suffix;
}

function bodyOf(detail?: Detail) {
  if (detail?.request) return { requestBody: detail.request };
  if (detail?.form) return { requestBody: { required: true, content: { 'multipart/form-data': { schema: detail.form } } } };
  if (detail?.body) return { requestBody: jsonBody(detail.body) };
  return {};
}

export function operation(route: Handler, spec: Definition) {
  const key = signature(route);
  const reading = route.method === 'GET' ? readingDocument.paths[route.path]?.get : undefined;
  const detail = details.get(spec.aliasFor ?? key);
  const scoped = ['admin', 'account'].includes(spec.access);
  const errors = new Set([...(detail?.errors ?? []), ...(scoped ? [401] : []), ...(spec.access === 'admin' ? [403] : [])]);
  const responses: Responses = {};
  if (detail?.responses) {
    Object.assign(responses, detail.responses);
  } else if (detail) {
    responses[200] = jsonResponse('成功', success(detail.data, detail.paginated ? 'page' : 'none'));
  } else if (reading) {
    Object.assign(responses, reading.responses);
  } else {
    throw new Error('缺少请求和响应契约 ' + key);
  }
  for (const code of errors) {
    if (!statuses[code]) throw new Error('缺少错误说明 ' + code);
    responses[code] ??= { $ref: '#/components/responses/Error' + code };
  }
  const params = detail?.params ?? reading?.parameters ?? [];
  const pathFields = route.path === '/api/v1/posts/{id}' && route.method === 'GET' ? [] : params;
  // The private contract also documents unlisted entries that are only visible to authors.
  const parameters = resolveParams(route.path, pathFields);
  if (reading && ['getPost', 'getPostBySlug', 'getPostByDisplayId'].includes(reading.operationId)) {
    parameters.push({ name: 'track', in: 'query', schema: { type: 'string', enum: ['1'] }, required: false,
      description: '兼容参数。传 1 可能累加已发布文章的阅读量。预取、预览与自动读取时省略。' });
  }
  if (route.method === 'GET' && route.path === '/api/v1/moments') {
    parameters.push({ name: 'visibility', in: 'query', schema: { type: 'string' }, required: false, description: '管理员可筛选可见性' });
  }
  const description = [
    accessNotes[spec.access], detail?.note || (reading ? '匿名阅读时，' + reading.description : ''),
    spec.aliasFor && '兼容入口，新代码请使用 ' + spec.aliasFor + '。',
  ].filter(Boolean).join('');
  return {
    operationId: reading?.operationId ?? operationId(route), tags: [spec.domain], summary: spec.summary,
    ...(description ? { description } : {}),
    security: detail?.security ?? security(spec.access),
    'x-access': spec.access, 'x-handler': route.file,
    'x-contract-level': 'fields',
    ...(spec.aliasFor ? { deprecated: true, 'x-alias-for': spec.aliasFor } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...bodyOf(detail),
    responses,
  };
}

export type Entry = {
  handler: Handler;
  key: string;
  policy: Definition;
  spec: ReturnType<typeof operation>;
  calls: Endpoint[];
};

export function buildEntries(routes: Handler[], calls: Map<string, Endpoint[]>) {
  const seen = new Set<string>();
  const names = new Set<string>();
  const entries: Entry[] = [];
  for (const handler of routes) {
    const key = signature(handler);
    const definition = registry.get(key);
    if (!definition) throw new Error('新接口缺少用途和权限登记 ' + key);
    if (handler.admin !== (definition.access === 'admin')) throw new Error('withAdmin 与登记权限不符 ' + key);
    if (definition.aliasFor && registry.get(definition.aliasFor)?.access !== definition.access) {
      throw new Error('别名的目标或权限不匹配 ' + key);
    }
    const spec = operation(handler, definition);
    if ((definition.access === 'author' || definition.access === 'device') &&
        JSON.stringify(spec.security) !== JSON.stringify(security(definition.access))) {
      throw new Error('作者入口的设备授权与登记权限不符 ' + key);
    }
    if (names.has(spec.operationId)) throw new Error('重复 operationId ' + spec.operationId);
    seen.add(key);
    names.add(spec.operationId);
    entries.push({ handler, key, policy: definition, spec, calls: calls.get(key) || [] });
  }
  for (const key of new Set([...registry.keys(), ...details.keys()])) {
    if (!seen.has(key)) throw new Error('无对应实现的登记或字段定义 ' + key);
  }
  for (const path of Object.keys(readingDocument.paths)) {
    const key = 'GET ' + path;
    if (!seen.has(key) || !['public', 'mixed'].includes(registry.get(key)!.access)) {
      throw new Error('公开文档中存在未实现或权限不符合条件的接口 ' + key);
    }
  }
  return entries;
}

export function privateDocument(entries: Entry[]) {
  const paths: Record<string, Record<string, Entry['spec']>> = {};
  for (const { handler, spec } of entries) (paths[handler.path] ??= {})[handler.method.toLowerCase()] = spec;
  return {
    openapi: '3.1.1',
    info: { title: 'Utterlog 开发接口', version: '1.0.0',
      description: '供仓库内开发使用。x-access 说明访问条件。列出常用字段或非 JSON 响应协议，允许兼容字段。使用前核对兼容与迁移说明。' },
    servers: [{ url: '/' }],
    tags: [...new Set(entries.map(e => e.policy.domain))].map(name => ({ name })),
    paths,
    components: {
      schemas: { ...readingDocument.components.schemas, ...internalSchemas },
      responses: errorResponses,
      securitySchemes: {
        authorCookie: { type: 'apiKey', in: 'cookie', name: '__Host-utterlog-author' },
        authorDevice: { type: 'http', scheme: 'bearer', bearerFormat: 'opaque' },
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        streamToken: { type: 'apiKey', in: 'query', name: 'token' },
      },
    },
  };
}

export function catalogue(entries: Entry[]) {
  const v1 = entries.filter(e => e.handler.path.startsWith('/api/v1/'));
  const matched = entries.filter(e => e.calls.length);
  const lines = [
    '# HTTP 操作目录', '',
    '<!-- 由 bun run api:generate 生成，请改登记表和契约源文件。 -->', '',
    `共 ${entries.length} 项操作，${v1.length} 项属于 /api/v1，其余为缓存刷新及预检。均列出常用字段或传输协议。${matched.length} 项在仓库内识别到前端调用。`, '',
    '按方法和路径计数。封闭的动作、内容资源和同步平台分别展开，开放的 ID 与别名保留为参数。每个操作链接到路由实现。', '',
    '调用列是可静态识别的请求声明位置，包含共用封装。空白不能证明无人使用，SSR 直调、外部程序和运行期拼接需另查。用 `bun run api:find comments` 查看调用文件与行号。', '',
    '[开发规范](./development.md) · [请求约定](./conventions.md) · [迁移说明](./migration.md) · [OpenAPI](./openapi.json)', '',
  ];
  for (const domain of new Set([...registry.values()].map(v => v.domain))) {
    const group = entries.filter(e => e.policy.domain === domain);
    lines.push(`## ${domain}（${group.length}）`, '', '| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |',
      '|---|---|---|---|---|');
    for (const entry of group) {
      const { policy, handler, calls, spec } = entry;
      const files = [...new Set(calls.map(c => c.file))].map(file => {
        const side = file.startsWith('app/admin/') ? '后台' : file.startsWith('app/shared/') ? '共享' : '前台';
        return `[${side}·${file.split('/').at(-1)}](../${file})`;
      });
      const level = spec.responses[200] && 'content' in spec.responses[200] &&
        'application/json' in (spec.responses[200].content as Schema) ? 'JSON' : '其他协议';
      const alias = policy.aliasFor ? ' → ' + policy.aliasFor : '';
      lines.push(`| [\`${entry.key}\`](../${handler.file}) | ${policy.summary}${alias} | ${accessLabels[policy.access]} | ${level} | ${files.join('、') || '—'} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
