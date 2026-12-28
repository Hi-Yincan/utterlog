# 作者端开发手册

本文用「打开工作台 → 保存草稿 → 校对 → 发布 → 处理反馈」串起现有接口。第一阶段用手机网页验证流程，之后 Flutter 可复用同一份[HTTP 契约](./openapi.json)。路径均相对 `/api/v1`，请求与错误格式见[请求约定](./conventions.md)。

## 1. 建立会话

1. `POST /auth/login` 发送 `email` 和 `password`。登录成功时 `data` 含 `user`、`access_token`、`refresh_token`、`token_type`、`expires_in` 和 `expires_at`。
2. 若 `data.require_2fa` 为 true，先保存短期的 `temp_token`。五分钟内向 `POST /auth/totp/validate` 发送 `temp_token` 和 `code`。这一步成功后才取得正式会话。临时凭据不持久化。
3. 登录后用 `Authorization: Bearer <access_token>` 访问受保护的操作。`GET /auth/me` 确认当前账号和角色。`GET /profile` 用于个人资料。没有管理员权限时隐藏管理入口，同时处理服务端 403。
4. 需要续期时，`POST /auth/refresh` 发送 `refresh_token`。刷新返回一对令牌，不包含 `user`。同一会话并发请求只刷新一次。替换本地令牌时确认当前会话仍然一致，避免旧请求覆盖新登录。
5. 退出时先保存当前访问令牌用于 `POST /auth/logout`，同时清除本地会话。服务端成功注销后，这个账号已经签发的访问与刷新令牌都会失效，其他设备也要重新登录。离线清除本地状态无法保证远端已经撤销。

`expires_in` 取服务端配置，不能写死为一天。`expires_at` 是 Unix 秒。不要把密码、二次验证码或凭据放进 URL、分析日志、崩溃报告或模型上下文。网页端参考[共享账号客户端](../app/shared/api/account-client.ts)。后续移动端在系统凭据存储中保存刷新凭据，内存中使用访问令牌。

## 2. 首屏和导航

| 页面 | 请求 | 注意点 |
|---|---|---|
| 工作台 | `GET /admin/bootstrap` | 已有 `stats`、`recent_posts`、`recent_comments`、`recent_moment_comments`。同屏不用再请求一次统计概要 |
| 标题栏角标 | `GET /admin/header-counts` | 只需 `unread` 与 `pending_comments` 时使用 |
| 草稿 | `GET /posts?type=post&status=draft&page=1&per_page=20` | 管理员省略 status 可能看到所有状态。普通用户只见已发布记录 |
| 编辑器 | `GET /posts/{id}` | 取正文与关系。列表仅用于选取，不能用来覆盖详情 |
| 分类与标签 | `GET /categories?page=1&per_page=20`、`GET /tags?search=旅行` | 选择器可按关键词查。未分页模式有 500 条上限 |
| 媒体 | `GET /media?category=image&page=1&per_page=20` | 选用已有 `data[].url`。上传完成后刷新对应页 |
| 消息 | `GET /notifications`、`GET /notifications/unread-count` | 进入页面前按需查一次。事件流心跳不能当作新通知正文 |

预览和公开阅读与编辑请求使用不同的缓存键。尤其注意从管理账号登出、切换站点或降级到普通权限时清理旧草稿缓存。搜索框取消旧请求，禁止慢请求覆盖新结果。

## 3. 草稿和发布

下例只说明请求体，ID 和内容均为虚构示例。请在自己的测试站创建样本。调用前由界面完成登录。

**保存草稿。** 先选分类得到主键。`POST /posts` 显式传入 `status`。标题修改会影响自动别名，若想保持地址，记得同时传原 `slug`。

```json
{
  "title": "沿海慢车",
  "slug": "coast-by-train",
  "type": "post",
  "status": "draft",
  "content": "第一站，清晨六点。",
  "category_ids": [3],
  "tag_names": ["铁路", "旅行"],
  "allow_comment": true
}
```

假设响应为 `data.id = -8`。把服务端 ID 和本地草稿标识分开保存。编辑期间串行发送同一篇的写请求，合并尚未发送的输入。发生网络超时时先确认服务端状态，避免重复创建。当前接口没有强制的版本冲突保护，跨端继续编辑前重新取详情并比较内容及 `updated_at`。

**更新正文。** `PUT /posts/-8` 只提交要改变的字段。正文会影响字数和摘要，需保留人工摘要时一并传入 `excerpt`。省略 `tag_names`、`category_ids`、`episodes` 或 `footprints` 会保留相应关系。`meta` 是整个对象，不能当作递归合并。

```json
{ "content": "第一站，清晨六点。窗外是海。", "excerpt": "一段沿海旅程" }
```

**上传封面。** `POST /media/upload` 使用 `FormData` 的 `file` 和可选 `folder`。把响应的 `data.url` 写入 `cover_url`，空字符串清除封面。上传和文章保存是两个动作，文章失败后不必重复上传，也不要自动删除可能已被其他文章引用的文件。

**确认发布。** 保存完仍在编辑的字段后，显示标题、状态、发布时间和公开范围。用户确认后调用 `PUT /posts/-8`。

```json
{ "status": "publish" }
```

转正后假设 `data.id = 42`。更新本地映射、编辑路由和缓存，后续使用 `GET /posts/42`。公开链接按返回的 `display_id` 或 `slug` 与站点永久链接配置生成。不能把负数取绝对值，不能假设编号等于主键。写入已成功、界面刷新失败时只重新读取。若发布超时，先查草稿和同 slug 的公开版本，再决定是否重提。

## 4. 处理反馈

| 操作 | 文章评论 | 说说评论 |
|---|---|---|
| 待审列表 | `GET /comments?status=pending&page=1` | `GET /moment-comments?status=pending&page=1` |
| 列表位置 | `data`，分页在 `meta` | `data.data`，分页在 `data.meta`，每页最多 100 |
| 通过 | `PATCH /comments/{id}/approve` | `PATCH /moment-comments/{id}` |
| 回复 | `POST /comments/{id}/reply` | `POST /moment-comments/{id}/reply` |
| 编辑 | `PUT /comments/{id}` | `PUT /moment-comments/{id}` |

统一收件箱要保存来源和记录 ID 两项。回复正文用 `{"content":"收到，谢谢你的补充！"}`。`notified` 只表示通知结果，发送邮件失败时不要重新提交同一条回复。批量处理文章评论优先传入明确 `ids` 和 `action`。删除、全选、跨页操作单独确认并显示数量。

## 5. 多端验收

- 两步验证、会话到期、并发请求和退出过程中迟到的刷新结果都有测试。普通登录账号不能获得管理员数据。
- 空站点、超过一页的集合、旧客户端省略字段、大文件与断网时都有可恢复状态。草稿内容在请求失败时仍可继续编辑。
- 草稿转正后核对分类、标签、分集与足迹。不再请求旧主键。两个客户端同时发布同一草稿只能成功一次。
- 手机端首次打开只获取当前界面需要的资源。操作成功后局部刷新相关记录、计数与列表。保留滚动位置和输入内容。
- 设备级撤销、服务端幂等键和跨端版本冲突校验仍属于后续工作。Agent 提议修改时单独展示差异，作者确认后才提交，发布另行确认。
