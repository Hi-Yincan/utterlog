# HTTP 请求与响应约定

查具体操作请看[目录](./catalogue.md)或[完整 OpenAPI](./openapi.json)。本文记录正在使用的 v1 行为，新增接口还需遵守[开发规范](./development.md)。

## 地址与版本

默认服务根地址为站点自身的 HTTPS 源，本地示例用 `http://localhost:9260`。除 `/api/revalidate` 外，本文和作者手册中的简写路径都接在 `/api/v1` 之后。OpenAPI 已含完整路径，导入工具时只填源地址，避免拼出两次 `/api/v1`。页面 `/api-docs` 和文件 `/api-docs/openapi.json` 是公开参考资料。

客户端用路径段编码处理 slug 和文件名，用查询参数构造器处理检索词。通常发送 `Accept: application/json`，JSON 请求体使用 `Content-Type: application/json`。文件上传用 `multipart/form-data`，由客户端编码器生成 boundary。下载、RSS、邮件确认页和事件流读取各自的 Content-Type。

## JSON 信封

```json
{
  "success": true,
  "data": [{ "id": 42, "title": "沿海慢车" }],
  "meta": {
    "request_id": "87d7aa41-fa52-45d9-9247-a5d61afbc114",
    "timestamp": "2026-05-17T08:00:00.000Z",
    "page": 1,
    "per_page": 20,
    "total": 1,
    "total_pages": 1,
    "has_more": false
  }
}
```

这是展示层级的节选。普通成功响应有 `success`、`data` 和 `meta`，无返回值的操作通常为 `data: null`。非分页响应只保证 `request_id` 与 `timestamp` 两个元数据字段。`request_id` 用于一次响应的定位，不能作为写入幂等键。

```json
{
  "success": false,
  "error": { "code": "NOT_FOUND", "message": "文章不存在" },
  "meta": {
    "request_id": "7dd96de3-4e57-48ad-8d39-f586d643ef21",
    "timestamp": "2026-05-17T08:00:01.000Z"
  }
}
```

先判断 HTTP 状态和返回媒体类型，再解析 `success`。优先用 `error.code` 区分业务情形，`message` 用于提示，文案可能变化。代理超时、连接中断和框架级错误不保证有 JSON 响应。`success: true` 仅代表处理完成，检查实际结果，例如 `data.started`、`data.tracked`、`data.ok` 或 `data.status`。

| 状态 | 典型情形 | 调用方处理 |
|---|---|---|
| 400 | 参数无效、校验失败、业务状态不允许 | 展示提示，保留用户输入，修正后再提交 |
| 401 | 未认证、过期、撤销、临时或外部凭据不匹配 | 仅对受保护的登录会话尝试一次刷新。登录、刷新、注销和第三方回调单独处理 |
| 403 | 角色、归属或额外授权不足 | 停止重试，解释权限要求 |
| 404 | 不存在、不可见、已转正的旧草稿 ID | 清理过期引用，必要时用最新列表核对 |
| 405 | 路由存在，请求方法不支持 | 检查 `Allow` 和操作目录，勿把网页内容当成成功的 JSON 响应 |
| 409 | 已有互斥任务或冲突 | 先查询现有任务或记录 |
| 413、429 | 请求过大、限流 | 缩小请求或按服务指示退避，切勿循环重发 |
| 5xx、无响应 | 内部、网关、依赖服务或网络错误 | 只为适合重试的操作设置次数和超时上限。写入结果未确定时先核对 |

## 身份与可见性

| `x-access` | 使用条件 |
|---|---|
| `public`、`mixed` | 匿名可读。部分页面有额外登录态，管理员可能获得草稿、更多字段或管理筛选。公开采集应省略凭据 |
| `login`、`challenge`、`account` | 登录与找回、临时凭据、本人登录态各有不同用途 |
| `admin` | `Authorization: Bearer <access_token>`，服务端查询账号状态、令牌版本与管理员角色 |
| `interaction`、`owner`、`link` | 访客互动可受限流和验证码约束。编辑使用对应 Cookie，邮件链接使用独立凭据 |
| `sync`、`hook`、`passport` | 来源站点、平台回调、外部身份各自验证。同步状态查询优先使用两个同步头 |
| `stream` | EventSource 的历史 token 参数。连接定期复核会话，断开后按需重连 |
| `setup`、`preflight` | 安装阶段有独立状态门槛，预检无正文 |

混合读取可能在会话失效后按访客权限成功返回。作者端用 `GET /auth/me` 或受保护操作核对管理会话，不能靠公开请求返回 200 判断登录。登录与刷新流程见[作者手册](./author.md)。OpenAPI 中 `security: []` 不能单独推断匿名可用，回调、临时令牌、安装和邮件链接还需查看 `x-access`、参数与正文要求。

## 分页、ID 和时间

- 常规分页使用 `page`、`per_page`，默认 1 和 20，多数列表上限 500。优先取 `meta.has_more`。不依赖空列表的总页数，常规列表最少为 1，历史 AI 日志可为 0。只有标出 `limit` 的接口才兼容该参数。
- 分类与标签在未传页码、数量或检索参数时是选择器模式，最多取 500，只有普通元数据。`include_empty=true` 本身不会开启分页。需要遍历时显式传 `page=1&per_page=20`。
- 管理说说评论按历史结构使用 `data.data` 与 `data.meta`。相册详情在 `data` 内带照片及分页。请按操作解析，避免对所有数组统一套用一份解码器。
- `id` 是记录主键，`display_id` 是已发布文章的对外编号，`slug` 是路径别名。文章草稿可能使用负主键，发布后采用响应给出的新主键。不同资源的 ID 空间互相独立。
- `meta.timestamp` 使用 UTC ISO 8601。凭据 `expires_at` 是 Unix 秒，`expires_in` 为秒数。`created_at` 一类旧字段常为 Unix 秒，部分 PostgreSQL bigint 经由字符串传输。`published_at` 使用站点当地的日历时间，编辑框原样发送 `YYYY-MM-DDTHH:mm:ss`，勿二次加减时差。
- 缺省、空字符串、空集合与 `null` 在不同写入接口有不同语义。文章关系数组省略表示保留，传空标签会清空，空分类会尝试回退到默认分类。分类与标签表单按完整内容提交。客户端应接受向后兼容的额外字段。

## 协议例外

| 操作 | 特殊点 |
|---|---|
| `GET /feed` | 可返回 RSS XML、HTML 预览或 304 |
| `GET /notifications/stream` | SSE，当前包含连接提示和心跳，通知数据仍需调用列表读取 |
| `GET /comments/moderate` 和同路径 POST | GET 展示确认页，POST 提交。历史退订链接 GET 有写入效果 |
| `GET /backup/download/{filename}`、媒体封面与音频代理 | 下载或流，部分支持 206。错误可能改用 JSON |
| `POST /csp-report`、`OPTIONS /api/revalidate` | 成功 204，无响应体 |
| `POST /api/revalidate` | 自有成功结构。清理匹配的临时标签，无法据此证明所有页面缓存已刷新 |

[OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html) 是这里的机器可读格式。部分字段通过 [Zod 的 JSON Schema 转换](https://zod.dev/json-schema)复用输入校验器，其他字段由领域定义维护。转换描述常用的网络输入格式。组合约束、授权、状态变化、动态扩展字段和第三方返回值仍需查具体操作和测试。
