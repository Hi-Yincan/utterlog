# HTTP 操作目录

<!-- 由 bun run api:generate 生成，请改登记表和契约源文件。 -->

共 317 项操作，315 项属于 /api/v1，其余为缓存刷新及预检。均列出常用字段或传输协议。254 项在仓库内识别到前端调用。

按方法和路径计数。封闭的动作、内容资源和同步平台分别展开，开放的 ID 与别名保留为参数。每个操作链接到路由实现。

调用列是可静态识别的请求声明位置，包含共用封装。空白不能证明无人使用，SSR 直调、外部程序和运行期拼接需另查。用 `bun run api:find comments` 查看调用文件与行号。

[开发规范](./development.md) · [请求约定](./conventions.md) · [迁移说明](./migration.md) · [OpenAPI](./openapi.json)

## 身份与账号（24）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`POST /api/v1/auth/forgot-password`](../app/start/src/routes/api/v1/auth/forgot-password.ts) | 申请密码重置邮件 | 登录或找回流程 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`POST /api/v1/auth/login`](../app/start/src/routes/api/v1/auth/login.ts) | 登录，必要时进入两步验证 | 登录或找回流程 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`POST /api/v1/auth/logout`](../app/start/src/routes/api/v1/auth/logout.ts) | 注销账号的既有会话 | 登录本人 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`GET /api/v1/auth/me`](../app/start/src/routes/api/v1/auth/me.ts) | 核对当前登录身份 | 登录本人 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`GET /api/v1/auth/passkey/available`](../app/start/src/routes/api/v1/auth/passkey/available.ts) | 查询通行密钥可用性 | 匿名可读 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`POST /api/v1/auth/passkey/login/begin`](../app/start/src/routes/api/v1/auth/passkey/$flow/$action.ts) | 发起通行密钥登录 | 登录或找回流程 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`POST /api/v1/auth/passkey/login/finish`](../app/start/src/routes/api/v1/auth/passkey/$flow/$action.ts) | 完成通行密钥登录 | 临时凭据 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`POST /api/v1/auth/passkey/register/begin`](../app/start/src/routes/api/v1/auth/passkey/$flow/$action.ts) | 发起通行密钥注册 | 登录本人 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`POST /api/v1/auth/passkey/register/finish`](../app/start/src/routes/api/v1/auth/passkey/$flow/$action.ts) | 完成通行密钥注册 | 登录本人 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`PUT /api/v1/auth/password`](../app/start/src/routes/api/v1/auth/password.ts) | 更改密码并撤销会话 | 登录本人 | JSON | [后台·Profile.tsx](../app/admin/src/pages/Profile.tsx) |
| [`POST /api/v1/auth/refresh`](../app/start/src/routes/api/v1/auth/refresh.ts) | 换发访问与刷新令牌 | 临时凭据 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`POST /api/v1/auth/reset-password`](../app/start/src/routes/api/v1/auth/reset-password.ts) | 使用邮件令牌重置密码 | 临时凭据 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`POST /api/v1/auth/totp/disable`](../app/start/src/routes/api/v1/auth/totp/$action.ts) | 关闭两步验证 | 登录本人 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`POST /api/v1/auth/totp/setup`](../app/start/src/routes/api/v1/auth/totp/$action.ts) | 生成两步验证配置 | 登录本人 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`POST /api/v1/auth/totp/validate`](../app/start/src/routes/api/v1/auth/totp/$action.ts) | 完成登录的第二步 | 临时凭据 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`POST /api/v1/auth/totp/verify`](../app/start/src/routes/api/v1/auth/totp/$action.ts) | 确认开启两步验证 | 登录本人 | JSON | [共享·account-client.ts](../app/shared/api/account-client.ts) |
| [`GET /api/v1/captcha/challenge`](../app/start/src/routes/api/v1/captcha/challenge.ts) | 获取验证码挑战 | 匿名可读 | JSON | [前台·CommentCaptcha.tsx](../app/start/src/web/components/blog/CommentCaptcha.tsx) |
| [`GET /api/v1/captcha/image`](../app/start/src/routes/api/v1/captcha/image.ts) | 获取验证码图片 | 匿名可读 | JSON | [前台·CommentCaptcha.tsx](../app/start/src/web/components/blog/CommentCaptcha.tsx) |
| [`GET /api/v1/passkeys`](../app/start/src/routes/api/v1/passkeys/index.ts) | 列出本人的通行密钥 | 登录本人 | JSON | [后台·Profile.tsx](../app/admin/src/pages/Profile.tsx) |
| [`DELETE /api/v1/passkeys/{id}`](../app/start/src/routes/api/v1/passkeys/$id.ts) | 移除本人的通行密钥 | 登录本人 | JSON | [后台·Profile.tsx](../app/admin/src/pages/Profile.tsx) |
| [`POST /api/v1/passport/identify`](../app/start/src/routes/api/v1/passport/identify.ts) | 识别外部访客身份 | 外部身份凭证 | JSON | — |
| [`GET /api/v1/profile`](../app/start/src/routes/api/v1/profile/index.ts) | 读取个人资料与头像来源 | 登录本人 | JSON | [后台·Profile.tsx](../app/admin/src/pages/Profile.tsx) |
| [`PUT /api/v1/profile`](../app/start/src/routes/api/v1/profile/index.ts) | 更新个人资料 | 登录本人 | JSON | [后台·Profile.tsx](../app/admin/src/pages/Profile.tsx) |
| [`POST /api/v1/profile/send-code`](../app/start/src/routes/api/v1/profile/send-code.ts) | 发送账号验证码 | 登录本人 | JSON | [后台·Profile.tsx](../app/admin/src/pages/Profile.tsx) |

## 文章与分类（21）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`GET /api/v1/categories`](../app/start/src/routes/api/v1/categories.ts) | 分类列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/categories`](../app/start/src/routes/api/v1/categories.ts) | 新建分类 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/categories/{id}`](../app/start/src/routes/api/v1/categories/$id.ts) | 分类详情 | 公开读，管理员有扩展权限 | JSON | — |
| [`PUT /api/v1/categories/{id}`](../app/start/src/routes/api/v1/categories/$id.ts) | 更新分类 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/categories/{id}`](../app/start/src/routes/api/v1/categories/$id.ts) | 删除分类 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/posts`](../app/start/src/routes/api/v1/posts.ts) | 文章或页面列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·Header.tsx](../app/start/src/web/themes/Azure/Header.tsx)、[前台·HomePage.tsx](../app/start/src/web/themes/Azure/HomePage.tsx)、[前台·Sidebar.tsx](../app/start/src/web/themes/Azure/Sidebar.tsx)、[前台·Header.tsx](../app/start/src/web/themes/MacOSWindow/Header.tsx)、[前台·HomePage.tsx](../app/start/src/web/themes/MacOSWindow/HomePage.tsx)、[前台·ContextMenu.tsx](../app/start/src/web/themes/ShanYing/ContextMenu.tsx)、[前台·Header.tsx](../app/start/src/web/themes/ShanYing/Header.tsx)、[前台·HomePage.tsx](../app/start/src/web/themes/ShanYing/HomePage.tsx) |
| [`POST /api/v1/posts`](../app/start/src/routes/api/v1/posts.ts) | 新建文章或页面 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/posts/by-display-id/{displayId}`](../app/start/src/routes/api/v1/posts/by-display-id/$displayId.ts) | 按公开编号查询文章 | 公开读，管理员有扩展权限 | JSON | — |
| [`GET /api/v1/posts/slug/{slug}`](../app/start/src/routes/api/v1/posts/slug/$slug.ts) | 按别名查询文章 | 公开读，管理员有扩展权限 | JSON | — |
| [`GET /api/v1/posts/{id}`](../app/start/src/routes/api/v1/posts/$id.ts) | 文章或页面详情 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PUT /api/v1/posts/{id}`](../app/start/src/routes/api/v1/posts/$id.ts) | 更新文章或页面 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/posts/{id}`](../app/start/src/routes/api/v1/posts/$id.ts) | 删除文章或页面 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/posts/{id}/comments`](../app/start/src/routes/api/v1/posts/$id/comments.ts) | 文章下的公开评论 | 匿名可读 | JSON | — |
| [`GET /api/v1/posts/{id}/episodes`](../app/start/src/routes/api/v1/posts/$id/episodes.ts) | 读取分集 | 公开读，管理员有扩展权限 | JSON | — |
| [`GET /api/v1/posts/{id}/navigation`](../app/start/src/routes/api/v1/posts/$id/navigation.ts) | 读取相邻文章与导航 | 匿名可读 | JSON | [前台·PostNavigation.tsx](../app/start/src/web/components/blog/PostNavigation.tsx)、[前台·ContextMenu.tsx](../app/start/src/web/themes/ShanYing/ContextMenu.tsx) |
| [`GET /api/v1/posts/{id}/on-this-day`](../app/start/src/routes/api/v1/posts/$id/on-this-day.ts) | 查找往年今日的内容 | 匿名可读 | JSON | [前台·OnThisDay.tsx](../app/start/src/web/themes/ShanYing/OnThisDay.tsx) |
| [`GET /api/v1/tags`](../app/start/src/routes/api/v1/tags.ts) | 标签列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/tags`](../app/start/src/routes/api/v1/tags.ts) | 新建标签 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/tags/{id}`](../app/start/src/routes/api/v1/tags/$id.ts) | 标签详情 | 公开读，管理员有扩展权限 | JSON | — |
| [`PUT /api/v1/tags/{id}`](../app/start/src/routes/api/v1/tags/$id.ts) | 更新标签 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/tags/{id}`](../app/start/src/routes/api/v1/tags/$id.ts) | 删除标签 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |

## 评论与说说（28）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`GET /api/v1/comments`](../app/start/src/routes/api/v1/comments/index.ts) | 读取或筛选文章评论 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·comment-pages.ts](../app/start/src/web/lib/comment-pages.ts)、[前台·Sidebar.tsx](../app/start/src/web/themes/Azure/Sidebar.tsx) |
| [`POST /api/v1/comments`](../app/start/src/routes/api/v1/comments/index.ts) | 提交文章评论 | 访客交互 | JSON | [前台·CommentForm.tsx](../app/start/src/web/components/blog/CommentForm.tsx) |
| [`POST /api/v1/comments/batch`](../app/start/src/routes/api/v1/comments/batch.ts) | 批量变更评论状态或删除 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/comments/moderate`](../app/start/src/routes/api/v1/comments/moderate.ts) | 打开邮件审核页 | 邮件链接 | 其他协议 | — |
| [`POST /api/v1/comments/moderate`](../app/start/src/routes/api/v1/comments/moderate.ts) | 确认邮件审核动作 | 邮件链接 | 其他协议 | — |
| [`GET /api/v1/comments/pending-count`](../app/start/src/routes/api/v1/comments/pending-count.ts) | 统计待审与垃圾评论 | 管理员 | JSON | [后台·Comments.tsx](../app/admin/src/pages/Comments.tsx) |
| [`PUT /api/v1/comments/{id}`](../app/start/src/routes/api/v1/comments/$id.ts) | 编辑文章评论 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PATCH /api/v1/comments/{id}`](../app/start/src/routes/api/v1/comments/$id.ts) | 通过文章评论（旧入口） → PATCH /api/v1/comments/{id}/approve | 管理员 | JSON | — |
| [`DELETE /api/v1/comments/{id}`](../app/start/src/routes/api/v1/comments/$id.ts) | 删除文章评论 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PATCH /api/v1/comments/{id}/approve`](../app/start/src/routes/api/v1/comments/$id/approve.ts) | 通过文章评论 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PUT /api/v1/comments/{id}/edit`](../app/start/src/routes/api/v1/comments/$id/edit.ts) | 访客修订自己的留言 | 留言编辑凭证 | JSON | [前台·CommentList.tsx](../app/start/src/web/components/blog/CommentList.tsx) |
| [`POST /api/v1/comments/{id}/like`](../app/start/src/routes/api/v1/comments/$id/like.ts) | 切换评论点赞 | 访客交互 | JSON | — |
| [`POST /api/v1/comments/{id}/reply`](../app/start/src/routes/api/v1/comments/$id/reply.ts) | 以作者身份回复文章评论 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/moment-comments`](../app/start/src/routes/api/v1/moment-comments.ts) | 审核队列中的说说评论 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PUT /api/v1/moment-comments/{id}`](../app/start/src/routes/api/v1/moment-comments/$id.ts) | 编辑说说评论 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PATCH /api/v1/moment-comments/{id}`](../app/start/src/routes/api/v1/moment-comments/$id.ts) | 通过说说评论 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/moment-comments/{id}`](../app/start/src/routes/api/v1/moment-comments/$id.ts) | 删除说说评论 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/moment-comments/{id}/reply`](../app/start/src/routes/api/v1/moment-comments/$id/reply.ts) | 以作者身份回复说说评论 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/moments`](../app/start/src/routes/api/v1/moments/index.ts) | 说说列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·api.ts](../app/start/src/web/lib/api.ts)、[前台·HomePage.tsx](../app/start/src/web/themes/Azure/HomePage.tsx) |
| [`POST /api/v1/moments`](../app/start/src/routes/api/v1/moments/index.ts) | 新建说说 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`GET /api/v1/moments/recent-tags`](../app/start/src/routes/api/v1/moments/recent-tags.ts) | 汇总近期公开话题 | 匿名可读 | JSON | [前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`GET /api/v1/moments/{id}`](../app/start/src/routes/api/v1/moments/$id.ts) | 说说详情 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·MomentsClient.tsx](../app/start/src/web/components/pages/moments/MomentsClient.tsx)、[前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`PUT /api/v1/moments/{id}`](../app/start/src/routes/api/v1/moments/$id.ts) | 更新说说 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`DELETE /api/v1/moments/{id}`](../app/start/src/routes/api/v1/moments/$id.ts) | 删除说说 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`GET /api/v1/moments/{id}/comments`](../app/start/src/routes/api/v1/moments/$id/comments.ts) | 读取说说评论 | 匿名可读 | JSON | [前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`POST /api/v1/moments/{id}/comments`](../app/start/src/routes/api/v1/moments/$id/comments.ts) | 提交说说评论 | 访客交互 | JSON | [前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`POST /api/v1/moments/{id}/like`](../app/start/src/routes/api/v1/moments/$id/like.ts) | 切换说说点赞 | 访客交互 | JSON | [前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`GET /api/v1/unsubscribe/comment-reply`](../app/start/src/routes/api/v1/unsubscribe/comment-reply.ts) | 取消回复邮件订阅 | 邮件链接 | 其他协议 | — |

## 内容库（65）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`GET /api/v1/admin/footprints`](../app/start/src/routes/api/v1/admin/footprints/index.ts) | 管理足迹 | 管理员 | JSON | [后台·Footprints.tsx](../app/admin/src/pages/Footprints.tsx) |
| [`POST /api/v1/admin/footprints/geocode`](../app/start/src/routes/api/v1/admin/footprints/geocode.ts) | 解析地理坐标 | 管理员 | JSON | [后台·Footprints.tsx](../app/admin/src/pages/Footprints.tsx) |
| [`GET /api/v1/admin/footprints/places`](../app/start/src/routes/api/v1/admin/footprints/places.ts) | 查询地点 | 管理员 | JSON | [后台·Footprints.tsx](../app/admin/src/pages/Footprints.tsx) |
| [`PUT /api/v1/admin/footprints/{id}`](../app/start/src/routes/api/v1/admin/footprints/$id.ts) | 更新足迹 | 管理员 | JSON | [后台·Footprints.tsx](../app/admin/src/pages/Footprints.tsx) |
| [`GET /api/v1/admin/link-emails`](../app/start/src/routes/api/v1/admin/link-emails.ts) | 管理友链关联邮箱 | 管理员 | JSON | [后台·LinkEmailMatchDialog.tsx](../app/admin/src/components/links/LinkEmailMatchDialog.tsx) |
| [`PUT /api/v1/admin/link-emails`](../app/start/src/routes/api/v1/admin/link-emails.ts) | 保存友链关联邮箱 | 管理员 | JSON | [后台·LinkEmailMatchDialog.tsx](../app/admin/src/components/links/LinkEmailMatchDialog.tsx) |
| [`POST /api/v1/admin/link-icons`](../app/start/src/routes/api/v1/admin/link-icons.ts) | 更新友链图标 | 管理员 | JSON | [后台·Links.tsx](../app/admin/src/pages/Links.tsx) |
| [`GET /api/v1/albums`](../app/start/src/routes/api/v1/$resource.ts) | 相册列表 | 公开读，管理员有扩展权限 | JSON | [后台·Albums.tsx](../app/admin/src/pages/Albums.tsx) |
| [`POST /api/v1/albums`](../app/start/src/routes/api/v1/$resource.ts) | 新建相册 | 管理员 | JSON | [后台·Albums.tsx](../app/admin/src/pages/Albums.tsx) |
| [`GET /api/v1/albums/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 相册详情 | 公开读，管理员有扩展权限 | JSON | — |
| [`PUT /api/v1/albums/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 更新相册 | 管理员 | JSON | [后台·Albums.tsx](../app/admin/src/pages/Albums.tsx) |
| [`DELETE /api/v1/albums/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 删除相册 | 管理员 | JSON | [后台·Albums.tsx](../app/admin/src/pages/Albums.tsx) |
| [`GET /api/v1/albums/{id}/photos`](../app/start/src/routes/api/v1/albums/$id/photos.ts) | 管理相册中的照片 | 管理员 | JSON | [后台·Albums.tsx](../app/admin/src/pages/Albums.tsx) |
| [`POST /api/v1/albums/{id}/photos`](../app/start/src/routes/api/v1/albums/$id/photos.ts) | 将照片加入相册 | 管理员 | JSON | [后台·Albums.tsx](../app/admin/src/pages/Albums.tsx) |
| [`DELETE /api/v1/albums/{id}/photos/{mediaId}`](../app/start/src/routes/api/v1/albums/$id/photos/$mediaId.ts) | 从相册移除照片 | 管理员 | JSON | [后台·Albums.tsx](../app/admin/src/pages/Albums.tsx) |
| [`GET /api/v1/books`](../app/start/src/routes/api/v1/$resource.ts) | 图书列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/books`](../app/start/src/routes/api/v1/$resource.ts) | 新建图书 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/books/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 图书详情 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PUT /api/v1/books/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 更新图书 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/books/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 删除图书 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/footprints`](../app/start/src/routes/api/v1/footprints.ts) | 公开足迹 | 匿名可读 | JSON | [前台·FootprintsClient.tsx](../app/start/src/web/components/pages/footprints/FootprintsClient.tsx) |
| [`GET /api/v1/games`](../app/start/src/routes/api/v1/$resource.ts) | 游戏列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/games`](../app/start/src/routes/api/v1/$resource.ts) | 新建游戏 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/games/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 游戏详情 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PUT /api/v1/games/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 更新游戏 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/games/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 删除游戏 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/goods`](../app/start/src/routes/api/v1/$resource.ts) | 好物列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/goods`](../app/start/src/routes/api/v1/$resource.ts) | 新建好物 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/goods/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 好物详情 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PUT /api/v1/goods/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 更新好物 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/goods/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 删除好物 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/links`](../app/start/src/routes/api/v1/$resource.ts) | 友链列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·LegacyFeedsView.tsx](../app/start/src/web/components/pages/feeds/LegacyFeedsView.tsx)、[前台·NebulaFeedsView.tsx](../app/start/src/web/components/pages/feeds/NebulaFeedsView.tsx)、[前台·LegacyLinksView.tsx](../app/start/src/web/components/pages/links/LegacyLinksView.tsx)、[前台·NebulaLinksView.tsx](../app/start/src/web/components/pages/links/NebulaLinksView.tsx)、[前台·ShanYingLinksView.tsx](../app/start/src/web/components/pages/links/ShanYingLinksView.tsx) |
| [`POST /api/v1/links`](../app/start/src/routes/api/v1/$resource.ts) | 新建友链 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/links/apply`](../app/start/src/routes/api/v1/links/apply.ts) | 申请友链 | 访客交互 | JSON | [前台·LegacyLinksView.tsx](../app/start/src/web/components/pages/links/LegacyLinksView.tsx)、[前台·NebulaLinksView.tsx](../app/start/src/web/components/pages/links/NebulaLinksView.tsx)、[前台·ShanYingLinksView.tsx](../app/start/src/web/components/pages/links/ShanYingLinksView.tsx) |
| [`GET /api/v1/links/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 友链详情 | 公开读，管理员有扩展权限 | JSON | — |
| [`PUT /api/v1/links/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 更新友链 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/links/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 删除友链 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/location/reverse`](../app/start/src/routes/api/v1/location/reverse.ts) | 按坐标查询城市 | 匿名可读 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`GET /api/v1/movies`](../app/start/src/routes/api/v1/$resource.ts) | 影视列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/movies`](../app/start/src/routes/api/v1/$resource.ts) | 新建影视 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/movies/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 影视详情 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PUT /api/v1/movies/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 更新影视 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/movies/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 删除影视 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/music`](../app/start/src/routes/api/v1/$resource.ts) | 歌曲列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·usePlayer.ts](../app/start/src/web/components/pages/music/hooks/usePlayer.ts)、[前台·Footer.tsx](../app/start/src/web/themes/Azure/Footer.tsx) |
| [`POST /api/v1/music`](../app/start/src/routes/api/v1/$resource.ts) | 新建歌曲 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/music/proxy/{platform}/songs/{id}/{asset}`](../app/start/src/routes/api/v1/music/proxy/$platform/songs/$id/$asset.ts) | 读取指定平台的音乐资源 | 匿名可读 | 其他协议 | [前台·MusicPlayer.tsx](../app/start/src/web/components/blog/MusicPlayer.tsx) |
| [`GET /api/v1/music/search`](../app/start/src/routes/api/v1/music/search.ts) | 查找音乐记录 | 匿名可读 | JSON | [后台·Music.tsx](../app/admin/src/pages/Music.tsx)、[前台·usePlayer.ts](../app/start/src/web/components/pages/music/hooks/usePlayer.ts) |
| [`GET /api/v1/music/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 歌曲详情 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PUT /api/v1/music/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 更新歌曲 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/music/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 删除歌曲 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/playlists`](../app/start/src/routes/api/v1/$resource.ts) | 歌单列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·usePlayer.ts](../app/start/src/web/components/pages/music/hooks/usePlayer.ts) |
| [`POST /api/v1/playlists`](../app/start/src/routes/api/v1/$resource.ts) | 新建歌单 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/playlists/import`](../app/start/src/routes/api/v1/playlists/import.ts) | 导入歌单及歌曲 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/playlists/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 歌单详情 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·usePlayer.ts](../app/start/src/web/components/pages/music/hooks/usePlayer.ts) |
| [`PUT /api/v1/playlists/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 更新歌单 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/playlists/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 删除歌单 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/playlists/{id}/songs`](../app/start/src/routes/api/v1/playlists/$id/songs.ts) | 向歌单添加歌曲 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/playlists/{id}/songs`](../app/start/src/routes/api/v1/playlists/$id/songs.ts) | 从歌单移除歌曲 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/public/albums`](../app/start/src/routes/api/v1/public/albums/index.ts) | 公开相册列表 | 匿名可读 | JSON | [前台·AlbumsClient.tsx](../app/start/src/web/components/pages/albums/AlbumsClient.tsx) |
| [`GET /api/v1/public/albums/{id}`](../app/start/src/routes/api/v1/public/albums/$id.ts) | 公开相册及照片分页 | 匿名可读 | JSON | [前台·AlbumsClient.tsx](../app/start/src/web/components/pages/albums/AlbumsClient.tsx) |
| [`GET /api/v1/videos`](../app/start/src/routes/api/v1/$resource.ts) | 视频列表 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/videos`](../app/start/src/routes/api/v1/$resource.ts) | 新建视频 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/videos/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 视频详情 | 公开读，管理员有扩展权限 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`PUT /api/v1/videos/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 更新视频 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/videos/{id}`](../app/start/src/routes/api/v1/$resource/$id.ts) | 删除视频 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |

## 媒体（11）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`GET /api/v1/media`](../app/start/src/routes/api/v1/media/index.ts) | 查询媒体库 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`POST /api/v1/media/douban-import`](../app/start/src/routes/api/v1/media/douban-import.ts) | 导入豆瓣条目 | 管理员 | JSON | — |
| [`POST /api/v1/media/download-url`](../app/start/src/routes/api/v1/media/download-url.ts) | 从网址导入媒体 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`GET /api/v1/media/exif`](../app/start/src/routes/api/v1/media/exif.ts) | 查询公开图片元数据 | 匿名可读 | JSON | [前台·PostContent.tsx](../app/start/src/web/components/blog/PostContent.tsx) |
| [`POST /api/v1/media/parse`](../app/start/src/routes/api/v1/media/parse.ts) | 解析媒体网址 | 管理员 | JSON | [后台·import-url-modal.tsx](../app/admin/src/components/ui/import-url-modal.tsx) |
| [`GET /api/v1/media/random-cover`](../app/start/src/routes/api/v1/media/random-cover.ts) | 读取内置封面图片 | 匿名可读 | 其他协议 | — |
| [`GET /api/v1/media/stats`](../app/start/src/routes/api/v1/media/stats.ts) | 汇总媒体用量 | 管理员 | JSON | [后台·Settings.tsx](../app/admin/src/pages/Settings.tsx) |
| [`POST /api/v1/media/test-connection`](../app/start/src/routes/api/v1/media/test-connection.ts) | 检查存储连接 | 管理员 | JSON | [后台·Settings.tsx](../app/admin/src/pages/Settings.tsx) |
| [`POST /api/v1/media/upload`](../app/start/src/routes/api/v1/media/upload.ts) | 上传媒体文件 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[后台·PostCategories.tsx](../app/admin/src/pages/PostCategories.tsx)、[后台·Profile.tsx](../app/admin/src/pages/Profile.tsx)、[前台·api.ts](../app/start/src/web/lib/api.ts) |
| [`POST /api/v1/media/upload-branding`](../app/start/src/routes/api/v1/media/upload-branding.ts) | 上传站点标识 | 管理员 | JSON | [后台·Settings.tsx](../app/admin/src/pages/Settings.tsx) |
| [`DELETE /api/v1/media/{id}`](../app/start/src/routes/api/v1/media/$id.ts) | 删除媒体 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts)、[前台·api.ts](../app/start/src/web/lib/api.ts) |

## 阅读与订阅（17）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`GET /api/v1/archive/stats`](../app/start/src/routes/api/v1/archive/stats.ts) | 公开归档统计 | 匿名可读 | JSON | [前台·Footer.tsx](../app/start/src/web/themes/Azure/Footer.tsx) |
| [`GET /api/v1/coding`](../app/start/src/routes/api/v1/coding.ts) | 代码活动 | 匿名可读 | JSON | [后台·Pages.tsx](../app/admin/src/pages/Pages.tsx) |
| [`GET /api/v1/feed`](../app/start/src/routes/api/v1/feed.ts) | 读取订阅内容 | 匿名可读 | 其他协议 | — |
| [`GET /api/v1/i18n/current`](../app/start/src/routes/api/v1/i18n/current.ts) | 当前语言 | 匿名可读 | JSON | [后台·i18n.tsx](../app/admin/src/lib/i18n.tsx) |
| [`GET /api/v1/i18n/locales`](../app/start/src/routes/api/v1/i18n/locales.ts) | 语言清单 | 匿名可读 | JSON | [后台·Settings.tsx](../app/admin/src/pages/Settings.tsx) |
| [`GET /api/v1/i18n/{locale}`](../app/start/src/routes/api/v1/i18n/$locale.ts) | 指定语言的翻译 | 匿名可读 | JSON | — |
| [`GET /api/v1/owner`](../app/start/src/routes/api/v1/owner.ts) | 站长公开资料 | 匿名可读 | JSON | — |
| [`GET /api/v1/pictures/{id}`](../app/start/src/routes/api/v1/pictures/$id.ts) | 读取公开文章或说说仍在引用的图片 | 匿名可读 | 其他协议 | — |
| [`GET /api/v1/rss/parse`](../app/start/src/routes/api/v1/rss/parse.ts) | 解析订阅地址 | 匿名可读 | JSON | — |
| [`GET /api/v1/search`](../app/start/src/routes/api/v1/search.ts) | 站内检索 | 匿名可读 | JSON | — |
| [`GET /api/v1/search/keyword`](../app/start/src/routes/api/v1/search/keyword.ts) | 匿名查找公开文章的标题与站内阅读路径 | 匿名可读 | JSON | [前台·public-search.ts](../app/start/src/web/lib/public-search.ts) |
| [`POST /api/v1/search/rebuild`](../app/start/src/routes/api/v1/search/rebuild.ts) | 重建搜索索引 | 管理员 | JSON | — |
| [`GET /api/v1/social/feed-stats`](../app/start/src/routes/api/v1/social/feed-stats.ts) | 统计订阅动态 | 匿名可读 | JSON | [前台·LegacyFeedsView.tsx](../app/start/src/web/components/pages/feeds/LegacyFeedsView.tsx)、[前台·NebulaFeedsView.tsx](../app/start/src/web/components/pages/feeds/NebulaFeedsView.tsx)、[前台·ShanYingFeedsView.tsx](../app/start/src/web/components/pages/feeds/ShanYingFeedsView.tsx) |
| [`GET /api/v1/social/feed-timeline`](../app/start/src/routes/api/v1/social/feed-timeline.ts) | 读取订阅时间线 | 匿名可读 | JSON | [前台·LegacyFeedsView.tsx](../app/start/src/web/components/pages/feeds/LegacyFeedsView.tsx)、[前台·NebulaFeedsView.tsx](../app/start/src/web/components/pages/feeds/NebulaFeedsView.tsx) |
| [`POST /api/v1/social/fetch-feeds`](../app/start/src/routes/api/v1/social/fetch-feeds.ts) | 触发订阅刷新 | 管理员 | JSON | [后台·Links.tsx](../app/admin/src/pages/Links.tsx)、[前台·ShanYingFeedsView.tsx](../app/start/src/web/components/pages/feeds/ShanYingFeedsView.tsx) |
| [`GET /api/v1/social/fetch-feeds/status`](../app/start/src/routes/api/v1/social/fetch-feeds/status.ts) | 查看订阅刷新进度 | 管理员 | JSON | [后台·Links.tsx](../app/admin/src/pages/Links.tsx)、[前台·ShanYingFeedsView.tsx](../app/start/src/web/components/pages/feeds/ShanYingFeedsView.tsx) |
| [`GET /api/v1/stats/annual`](../app/start/src/routes/api/v1/stats/annual.ts) | 年度报告 | 匿名可读 | JSON | [前台·annual.tsx](../app/start/src/routes/annual.tsx) |

## 访问与统计（20）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`POST /api/v1/admin/analytics/purge`](../app/start/src/routes/api/v1/admin/analytics/purge.ts) | 清理历史访问日志 | 管理员 | JSON | [后台·Analytics.tsx](../app/admin/src/pages/Analytics.tsx) |
| [`GET /api/v1/admin/analytics/stats`](../app/start/src/routes/api/v1/admin/analytics/stats.ts) | 原始访问日志规模与访客数 | 管理员 | JSON | [后台·Analytics.tsx](../app/admin/src/pages/Analytics.tsx) |
| [`GET /api/v1/admin/bootstrap`](../app/start/src/routes/api/v1/admin/bootstrap.ts) | 后台首页首屏数据 | 管理员 | JSON | [后台·DashboardHome.tsx](../app/admin/src/pages/DashboardHome.tsx) |
| [`GET /api/v1/admin/header-counts`](../app/start/src/routes/api/v1/admin/header-counts.ts) | 未读通知与待审计数 | 管理员 | JSON | [后台·NotificationBell.tsx](../app/admin/src/components/layout/NotificationBell.tsx) |
| [`GET /api/v1/admin/stats`](../app/start/src/routes/api/v1/admin/stats.ts) | 后台概览统计 | 管理员 | JSON | — |
| [`GET /api/v1/analytics`](../app/start/src/routes/api/v1/analytics/index.ts) | 访问概览 | 管理员 | JSON | [后台·Analytics.tsx](../app/admin/src/pages/Analytics.tsx) |
| [`GET /api/v1/analytics/breakdown`](../app/start/src/routes/api/v1/analytics/$action.ts) | 分维度统计 | 管理员 | JSON | — |
| [`GET /api/v1/analytics/geoip`](../app/start/src/routes/api/v1/analytics/$action.ts) | IP 地理信息 | 管理员 | JSON | — |
| [`GET /api/v1/analytics/growth`](../app/start/src/routes/api/v1/analytics/$action.ts) | 按完整自然日比较两期文章浏览量与采集覆盖 | 管理员 | JSON | [后台·ArticleGrowth.tsx](../app/admin/src/components/dashboard/ArticleGrowth.tsx) |
| [`GET /api/v1/analytics/logs`](../app/start/src/routes/api/v1/analytics/$action.ts) | 访问日志 | 管理员 | JSON | — |
| [`GET /api/v1/analytics/map`](../app/start/src/routes/api/v1/analytics/$action.ts) | 地域分布 | 管理员 | JSON | [后台·VisitorMap.tsx](../app/admin/src/components/dashboard/VisitorMap.tsx) |
| [`GET /api/v1/analytics/online`](../app/start/src/routes/api/v1/analytics/$action.ts) | 实时在线情况 | 管理员 | JSON | [后台·VisitorMap.tsx](../app/admin/src/components/dashboard/VisitorMap.tsx)、[后台·Analytics.tsx](../app/admin/src/pages/Analytics.tsx) |
| [`GET /api/v1/analytics/posts`](../app/start/src/routes/api/v1/analytics/$action.ts) | 文章阅读排行 | 管理员 | JSON | — |
| [`GET /api/v1/analytics/visitors`](../app/start/src/routes/api/v1/analytics/$action.ts) | 访客列表 | 管理员 | JSON | [后台·Analytics.tsx](../app/admin/src/pages/Analytics.tsx) |
| [`GET /api/v1/online`](../app/start/src/routes/api/v1/online.ts) | 公开在线人数 | 匿名可读 | JSON | [前台·Footer.tsx](../app/start/src/web/themes/Azure/Footer.tsx)、[前台·Footer.tsx](../app/start/src/web/themes/ShanYing/Footer.tsx) |
| [`POST /api/v1/track`](../app/start/src/routes/api/v1/track.ts) | 记录浏览 | 访客交互 | JSON | [前台·PageViewTracker.tsx](../app/start/src/web/components/blog/PageViewTracker.tsx) |
| [`POST /api/v1/track/duration`](../app/start/src/routes/api/v1/track/duration.ts) | 更新停留时长 | 访客交互 | JSON | [前台·PageViewTracker.tsx](../app/start/src/web/components/blog/PageViewTracker.tsx) |
| [`GET /api/v1/visitor`](../app/start/src/routes/api/v1/visitor.ts) | 访客资料 | 匿名可读 | JSON | [前台·ProfileCard.tsx](../app/start/src/web/themes/Azure/ProfileCard.tsx) |
| [`GET /api/v1/visitor/geo`](../app/start/src/routes/api/v1/visitor/geo.ts) | 访客地理位置 | 匿名可读 | JSON | [前台·Footer.tsx](../app/start/src/web/themes/Azure/Footer.tsx) |
| [`GET /api/v1/visitor/weather`](../app/start/src/routes/api/v1/visitor/weather.ts) | 访客天气 | 匿名可读 | JSON | [前台·VisitorWeather.tsx](../app/start/src/web/themes/Azure/VisitorWeather.tsx)、[前台·HeroWeather.tsx](../app/start/src/web/themes/ShanYing/HeroWeather.tsx) |

## 站点与扩展（17）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`POST /api/revalidate`](../app/start/src/routes/api/revalidate.ts) | 刷新页面缓存 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`OPTIONS /api/revalidate`](../app/start/src/routes/api/revalidate.ts) | 缓存刷新预检 | 预检 | 其他协议 | — |
| [`GET /api/v1/admin/options`](../app/start/src/routes/api/v1/admin/options.ts) | 读取完整后台配置 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/options`](../app/start/src/routes/api/v1/options.ts) | 前台配置白名单 | 匿名可读 | JSON | [前台·LegacyLinksView.tsx](../app/start/src/web/components/pages/links/LegacyLinksView.tsx)、[前台·NebulaLinksView.tsx](../app/start/src/web/components/pages/links/NebulaLinksView.tsx)、[前台·ShanYingLinksView.tsx](../app/start/src/web/components/pages/links/ShanYingLinksView.tsx)、[前台·Footer.tsx](../app/start/src/web/themes/Azure/Footer.tsx) |
| [`POST /api/v1/options`](../app/start/src/routes/api/v1/options.ts) | 保存配置项（旧入口） → PUT /api/v1/options | 管理员 | JSON | — |
| [`PUT /api/v1/options`](../app/start/src/routes/api/v1/options.ts) | 保存配置项 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/options/test-credential`](../app/start/src/routes/api/v1/options/test-credential.ts) | 验证外部服务配置 | 管理员 | JSON | [后台·shared.tsx](../app/admin/src/pages/settings/shared.tsx) |
| [`POST /api/v1/options/test-email`](../app/start/src/routes/api/v1/options/test-email.ts) | 发送测试邮件 | 管理员 | JSON | [后台·EmailTab.tsx](../app/admin/src/pages/settings/EmailTab.tsx) |
| [`GET /api/v1/plugins`](../app/start/src/routes/api/v1/plugins/index.ts) | 插件清单 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/plugins/upload`](../app/start/src/routes/api/v1/plugins/upload.ts) | 上传插件 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/plugins/{id}`](../app/start/src/routes/api/v1/plugins/$id.ts) | 删除插件 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/plugins/{id}/activate`](../app/start/src/routes/api/v1/plugins/$id/$action.ts) | 启用插件 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/plugins/{id}/deactivate`](../app/start/src/routes/api/v1/plugins/$id/$action.ts) | 停用插件 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`GET /api/v1/themes`](../app/start/src/routes/api/v1/themes/index.ts) | 主题清单 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/themes/upload`](../app/start/src/routes/api/v1/themes/upload.ts) | 上传主题 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`DELETE /api/v1/themes/{id}`](../app/start/src/routes/api/v1/themes/$id.ts) | 删除主题 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |
| [`POST /api/v1/themes/{id}/activate`](../app/start/src/routes/api/v1/themes/$id/activate.ts) | 启用主题 | 管理员 | JSON | [后台·api.ts](../app/admin/src/lib/api.ts) |

## 安装与运维（24）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`POST /api/v1/admin/system/cleanup-database`](../app/start/src/routes/api/v1/admin/system/$action.ts) | 清理数据库 | 管理员 | JSON | [后台·Settings.tsx](../app/admin/src/pages/Settings.tsx) |
| [`POST /api/v1/admin/system/clear-cache`](../app/start/src/routes/api/v1/admin/system/$action.ts) | 清理站点缓存 | 管理员 | JSON | — |
| [`POST /api/v1/admin/system/clear-rss-cache`](../app/start/src/routes/api/v1/admin/system/$action.ts) | 清理订阅缓存 | 管理员 | JSON | [后台·Links.tsx](../app/admin/src/pages/Links.tsx) |
| [`POST /api/v1/admin/system/rebuild-stats`](../app/start/src/routes/api/v1/admin/system/$action.ts) | 重算统计 | 管理员 | JSON | [后台·RebuildStatsPanel.tsx](../app/admin/src/components/RebuildStatsPanel.tsx) |
| [`GET /api/v1/admin/system/releases`](../app/start/src/routes/api/v1/admin/system/$action.ts) | 发行清单 | 管理员 | JSON | [后台·SystemUpdatePanel.tsx](../app/admin/src/components/SystemUpdatePanel.tsx) |
| [`POST /api/v1/admin/system/upgrade`](../app/start/src/routes/api/v1/admin/system/$action.ts) | 发起升级 | 管理员 | JSON | [后台·SystemUpdatePanel.tsx](../app/admin/src/components/SystemUpdatePanel.tsx) |
| [`GET /api/v1/admin/system/upgrade/status`](../app/start/src/routes/api/v1/admin/system/upgrade/status.ts) | 升级进度 | 管理员 | JSON | [后台·SystemUpdatePanel.tsx](../app/admin/src/components/SystemUpdatePanel.tsx) |
| [`GET /api/v1/admin/system/version`](../app/start/src/routes/api/v1/admin/system/$action.ts) | 版本信息 | 管理员 | JSON | [后台·SystemUpdatePanel.tsx](../app/admin/src/components/SystemUpdatePanel.tsx)、[后台·VersionBadge.tsx](../app/admin/src/components/VersionBadge.tsx) |
| [`POST /api/v1/backup/create`](../app/start/src/routes/api/v1/backup/$action.ts) | 创建备份 | 管理员 | JSON | [后台·Tools.tsx](../app/admin/src/pages/Tools.tsx) |
| [`GET /api/v1/backup/download/{filename}`](../app/start/src/routes/api/v1/backup/download/$filename.ts) | 下载备份文件 | 管理员 | 其他协议 | [后台·Tools.tsx](../app/admin/src/pages/Tools.tsx) |
| [`POST /api/v1/backup/import`](../app/start/src/routes/api/v1/backup/$action.ts) | 导入备份 | 管理员 | JSON | [后台·Tools.tsx](../app/admin/src/pages/Tools.tsx) |
| [`GET /api/v1/backup/list`](../app/start/src/routes/api/v1/backup/$action.ts) | 备份列表 | 管理员 | JSON | [后台·Tools.tsx](../app/admin/src/pages/Tools.tsx) |
| [`GET /api/v1/backup/stats`](../app/start/src/routes/api/v1/backup/$action.ts) | 备份用量 | 管理员 | JSON | [后台·Tools.tsx](../app/admin/src/pages/Tools.tsx) |
| [`DELETE /api/v1/backup/{filename}`](../app/start/src/routes/api/v1/backup/$action.ts) | 删除备份 | 管理员 | JSON | [后台·Tools.tsx](../app/admin/src/pages/Tools.tsx) |
| [`POST /api/v1/csp-report`](../app/start/src/routes/api/v1/csp-report.ts) | 接收浏览器 CSP 报告 | 访客交互 | 其他协议 | — |
| [`GET /api/v1/health`](../app/start/src/routes/api/v1/health.ts) | 健康检查 | 匿名可读 | JSON | — |
| [`POST /api/v1/install/create-admin`](../app/start/src/routes/api/v1/install/create-admin.ts) | 建立首个管理员 | 安装阶段 | JSON | [前台·InstallPage.tsx](../app/start/src/web/components/pages/install/InstallPage.tsx) |
| [`POST /api/v1/install/finish`](../app/start/src/routes/api/v1/install/finish.ts) | 完成安装 | 安装阶段 | JSON | [前台·InstallPage.tsx](../app/start/src/web/components/pages/install/InstallPage.tsx) |
| [`GET /api/v1/install/status`](../app/start/src/routes/api/v1/install/status.ts) | 读取安装状态 | 安装阶段 | JSON | [前台·InstallPage.tsx](../app/start/src/web/components/pages/install/InstallPage.tsx) |
| [`POST /api/v1/setup/save`](../app/start/src/routes/api/v1/setup/save.ts) | 首次保存运行配置 | 安装阶段 | JSON | — |
| [`GET /api/v1/setup/status`](../app/start/src/routes/api/v1/setup/status.ts) | 读取配置阶段 | 安装阶段 | JSON | — |
| [`POST /api/v1/setup/test-db`](../app/start/src/routes/api/v1/setup/test-db.ts) | 安装前检查数据库 | 安装阶段 | JSON | — |
| [`GET /api/v1/system/status`](../app/start/src/routes/api/v1/system/status.ts) | 检查服务状态与管理端主机指标 | 公开读，管理员有扩展权限 | JSON | [后台·SystemStatusPanel.tsx](../app/admin/src/components/layout/SystemStatusPanel.tsx) |
| [`GET /api/v1/system/update-check`](../app/start/src/routes/api/v1/system/update-check.ts) | 检查可用更新 | 管理员 | JSON | — |

## 同步与通知（37）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`GET /api/v1/admin/sync/typecho/jobs`](../app/start/src/routes/api/v1/admin/sync/$platform/jobs.ts) | Typecho 同步任务 | 管理员 | JSON | [后台·SyncSitesPanel.tsx](../app/admin/src/components/SyncSitesPanel.tsx) |
| [`GET /api/v1/admin/sync/typecho/sites`](../app/start/src/routes/api/v1/admin/sync/$platform/sites.ts) | Typecho 来源站 | 管理员 | JSON | [后台·SyncSitesPanel.tsx](../app/admin/src/components/SyncSitesPanel.tsx) |
| [`POST /api/v1/admin/sync/typecho/sites`](../app/start/src/routes/api/v1/admin/sync/$platform/sites.ts) | 登记 Typecho 来源站 | 管理员 | JSON | [后台·SyncSitesPanel.tsx](../app/admin/src/components/SyncSitesPanel.tsx) |
| [`DELETE /api/v1/admin/sync/typecho/sites/{uuid}`](../app/start/src/routes/api/v1/admin/sync/$platform/sites/$uuid.ts) | 移除 Typecho 来源站 | 管理员 | JSON | [后台·SyncSitesPanel.tsx](../app/admin/src/components/SyncSitesPanel.tsx) |
| [`GET /api/v1/admin/sync/wordpress/jobs`](../app/start/src/routes/api/v1/admin/sync/$platform/jobs.ts) | WordPress 同步任务 | 管理员 | JSON | [后台·SyncSitesPanel.tsx](../app/admin/src/components/SyncSitesPanel.tsx) |
| [`GET /api/v1/admin/sync/wordpress/sites`](../app/start/src/routes/api/v1/admin/sync/$platform/sites.ts) | WordPress 来源站 | 管理员 | JSON | [后台·SyncSitesPanel.tsx](../app/admin/src/components/SyncSitesPanel.tsx) |
| [`POST /api/v1/admin/sync/wordpress/sites`](../app/start/src/routes/api/v1/admin/sync/$platform/sites.ts) | 登记 WordPress 来源站 | 管理员 | JSON | [后台·SyncSitesPanel.tsx](../app/admin/src/components/SyncSitesPanel.tsx) |
| [`DELETE /api/v1/admin/sync/wordpress/sites/{uuid}`](../app/start/src/routes/api/v1/admin/sync/$platform/sites/$uuid.ts) | 移除 WordPress 来源站 | 管理员 | JSON | [后台·SyncSitesPanel.tsx](../app/admin/src/components/SyncSitesPanel.tsx) |
| [`POST /api/v1/import/typecho`](../app/start/src/routes/api/v1/import/$platform.ts) | 导入 Typecho | 管理员 | JSON | — |
| [`POST /api/v1/import/wordpress`](../app/start/src/routes/api/v1/import/$platform.ts) | 导入 WordPress | 管理员 | JSON | — |
| [`GET /api/v1/notifications`](../app/start/src/routes/api/v1/notifications/index.ts) | 通知列表 | 管理员 | JSON | [后台·NotificationBell.tsx](../app/admin/src/components/layout/NotificationBell.tsx) |
| [`POST /api/v1/notifications/read-all`](../app/start/src/routes/api/v1/notifications/read-all.ts) | 全部标记已读 | 管理员 | JSON | [后台·NotificationBell.tsx](../app/admin/src/components/layout/NotificationBell.tsx) |
| [`GET /api/v1/notifications/stream`](../app/start/src/routes/api/v1/notifications/stream.ts) | 实时通知流 | 会话流凭据 | 其他协议 | — |
| [`GET /api/v1/notifications/unread-count`](../app/start/src/routes/api/v1/notifications/unread-count.ts) | 未读通知数 | 管理员 | JSON | — |
| [`DELETE /api/v1/notifications/{id}`](../app/start/src/routes/api/v1/notifications/$id.ts) | 删除通知 | 管理员 | JSON | — |
| [`POST /api/v1/notifications/{id}/read`](../app/start/src/routes/api/v1/notifications/$id/read.ts) | 标记通知已读 | 管理员 | JSON | [后台·NotificationBell.tsx](../app/admin/src/components/layout/NotificationBell.tsx) |
| [`POST /api/v1/sync/typecho/batch`](../app/start/src/routes/api/v1/sync/$platform/$action.ts) | Typecho 发送批次 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/typecho/finish`](../app/start/src/routes/api/v1/sync/$platform/$action.ts) | Typecho 结束传输 | 同步站凭证 | JSON | — |
| [`GET /api/v1/sync/typecho/job/{id}/status`](../app/start/src/routes/api/v1/sync/$platform/job/$id/status.ts) | Typecho 同步进度 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/typecho/job/{id}/status`](../app/start/src/routes/api/v1/sync/$platform/job/$id/status.ts) | Typecho 同步进度 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/typecho/ping`](../app/start/src/routes/api/v1/sync/$platform/$action.ts) | Typecho 测试连接 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/typecho/rollback`](../app/start/src/routes/api/v1/sync/$platform/$action.ts) | Typecho 回滚任务 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/typecho/start`](../app/start/src/routes/api/v1/sync/$platform/$action.ts) | Typecho 创建任务 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/wordpress/batch`](../app/start/src/routes/api/v1/sync/$platform/$action.ts) | WordPress 发送批次 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/wordpress/finish`](../app/start/src/routes/api/v1/sync/$platform/$action.ts) | WordPress 结束传输 | 同步站凭证 | JSON | — |
| [`GET /api/v1/sync/wordpress/job/{id}/status`](../app/start/src/routes/api/v1/sync/$platform/job/$id/status.ts) | WordPress 同步进度 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/wordpress/job/{id}/status`](../app/start/src/routes/api/v1/sync/$platform/job/$id/status.ts) | WordPress 同步进度 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/wordpress/ping`](../app/start/src/routes/api/v1/sync/$platform/$action.ts) | WordPress 测试连接 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/wordpress/rollback`](../app/start/src/routes/api/v1/sync/$platform/$action.ts) | WordPress 回滚任务 | 同步站凭证 | JSON | — |
| [`POST /api/v1/sync/wordpress/start`](../app/start/src/routes/api/v1/sync/$platform/$action.ts) | WordPress 创建任务 | 同步站凭证 | JSON | — |
| [`POST /api/v1/telegram/get-chat-id`](../app/start/src/routes/api/v1/telegram/get-chat-id.ts) | 获取 Telegram 对话 ID | 管理员 | JSON | [后台·TelegramTab.tsx](../app/admin/src/pages/settings/TelegramTab.tsx) |
| [`POST /api/v1/telegram/setup-webhook`](../app/start/src/routes/api/v1/telegram/setup-webhook.ts) | 设置 Telegram 回调 | 管理员 | JSON | [后台·TelegramTab.tsx](../app/admin/src/pages/settings/TelegramTab.tsx) |
| [`POST /api/v1/telegram/test`](../app/start/src/routes/api/v1/telegram/test.ts) | 发送 Telegram 测试消息 | 管理员 | JSON | [后台·TelegramTab.tsx](../app/admin/src/pages/settings/TelegramTab.tsx) |
| [`POST /api/v1/telegram/webhook`](../app/start/src/routes/api/v1/telegram/webhook.ts) | 接收 Telegram 回调 | 外部回调 | JSON | — |
| [`POST /api/v1/wechat/inbound`](../app/start/src/routes/api/v1/wechat/inbound.ts) | 接收微信回调 | 外部回调 | JSON | — |
| [`GET /api/v1/wechat/status`](../app/start/src/routes/api/v1/wechat/status.ts) | 微信连接状态 | 管理员 | JSON | [后台·WeChatTab.tsx](../app/admin/src/pages/settings/WeChatTab.tsx) |
| [`POST /api/v1/wechat/test`](../app/start/src/routes/api/v1/wechat/test.ts) | 发送微信测试消息 | 管理员 | JSON | [后台·WeChatTab.tsx](../app/admin/src/pages/settings/WeChatTab.tsx) |

## AI（24）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`GET /api/v1/admin/ai-comments`](../app/start/src/routes/api/v1/admin/ai-comments/index.ts) | AI 评论队列 | 管理员 | JSON | [后台·AICommentsQueue.tsx](../app/admin/src/pages/AICommentsQueue.tsx) |
| [`DELETE /api/v1/admin/ai-comments/{id}`](../app/start/src/routes/api/v1/admin/ai-comments/$id.ts) | 删除队列项 | 管理员 | JSON | [后台·AICommentsQueue.tsx](../app/admin/src/pages/AICommentsQueue.tsx) |
| [`POST /api/v1/admin/ai-comments/{id}/approve`](../app/start/src/routes/api/v1/admin/ai-comments/$id/$action.ts) | 通过 AI 回复 | 管理员 | JSON | [后台·AICommentsQueue.tsx](../app/admin/src/pages/AICommentsQueue.tsx) |
| [`POST /api/v1/admin/ai-comments/{id}/regenerate`](../app/start/src/routes/api/v1/admin/ai-comments/$id/$action.ts) | 重新生成 AI 回复 | 管理员 | JSON | [后台·AICommentsQueue.tsx](../app/admin/src/pages/AICommentsQueue.tsx) |
| [`POST /api/v1/admin/ai-comments/{id}/reject`](../app/start/src/routes/api/v1/admin/ai-comments/$id/$action.ts) | 拒绝 AI 回复 | 管理员 | JSON | [后台·AICommentsQueue.tsx](../app/admin/src/pages/AICommentsQueue.tsx) |
| [`POST /api/v1/ai/batch-all`](../app/start/src/routes/api/v1/ai/$action.ts) | 批量处理文章 | 管理员 | JSON | — |
| [`POST /api/v1/ai/batch-delete`](../app/start/src/routes/api/v1/ai/$action.ts) | 删除批处理结果 | 管理员 | JSON | [后台·AiSettings.tsx](../app/admin/src/pages/AiSettings.tsx) |
| [`POST /api/v1/ai/batch-questions`](../app/start/src/routes/api/v1/ai/$action.ts) | 批量生成问题 | 管理员 | JSON | — |
| [`GET /api/v1/ai/batch-status`](../app/start/src/routes/api/v1/ai/$action.ts) | 批处理状态 | 管理员 | JSON | [后台·AiSettings.tsx](../app/admin/src/pages/AiSettings.tsx) |
| [`POST /api/v1/ai/batch-stop`](../app/start/src/routes/api/v1/ai/$action.ts) | 停止批处理 | 管理员 | JSON | [后台·AiSettings.tsx](../app/admin/src/pages/AiSettings.tsx) |
| [`POST /api/v1/ai/batch-summary`](../app/start/src/routes/api/v1/ai/$action.ts) | 批量生成摘要 | 管理员 | JSON | — |
| [`POST /api/v1/ai/cover`](../app/start/src/routes/api/v1/ai/$action.ts) | 生成封面 | 管理员 | JSON | [后台·PostCreate.tsx](../app/admin/src/pages/PostCreate.tsx)、[后台·PostEdit.tsx](../app/admin/src/pages/PostEdit.tsx) |
| [`POST /api/v1/ai/format`](../app/start/src/routes/api/v1/ai/$action.ts) | 整理格式 | 管理员 | JSON | [后台·Proofread.tsx](../app/admin/src/components/editor/Proofread.tsx) |
| [`POST /api/v1/ai/generate-image`](../app/start/src/routes/api/v1/ai/$action.ts) | 生成图片 | 管理员 | JSON | — |
| [`GET /api/v1/ai/logs`](../app/start/src/routes/api/v1/ai/$action.ts) | 调用日志 | 管理员 | JSON | [后台·AiLogs.tsx](../app/admin/src/pages/AiLogs.tsx) |
| [`GET /api/v1/ai/providers`](../app/start/src/routes/api/v1/ai/providers.ts) | 列出模型提供商 | 管理员 | JSON | [后台·AiSettings.tsx](../app/admin/src/pages/AiSettings.tsx) |
| [`POST /api/v1/ai/providers`](../app/start/src/routes/api/v1/ai/providers.ts) | 保存模型提供商 | 管理员 | JSON | [后台·AiSettings.tsx](../app/admin/src/pages/AiSettings.tsx) |
| [`DELETE /api/v1/ai/providers/{id}`](../app/start/src/routes/api/v1/ai/providers/$id.ts) | 删除模型提供商 | 管理员 | JSON | [后台·AiSettings.tsx](../app/admin/src/pages/AiSettings.tsx) |
| [`POST /api/v1/ai/query`](../app/start/src/routes/api/v1/ai/$action.ts) | 提交查询 | 管理员 | JSON | — |
| [`POST /api/v1/ai/slug`](../app/start/src/routes/api/v1/ai/$action.ts) | 建议别名 | 管理员 | JSON | [后台·PageCreate.tsx](../app/admin/src/pages/PageCreate.tsx)、[后台·PageEdit.tsx](../app/admin/src/pages/PageEdit.tsx)、[后台·PostCreate.tsx](../app/admin/src/pages/PostCreate.tsx)、[后台·PostEdit.tsx](../app/admin/src/pages/PostEdit.tsx) |
| [`GET /api/v1/ai/stats`](../app/start/src/routes/api/v1/ai/$action.ts) | 调用统计 | 管理员 | JSON | [后台·AiLogs.tsx](../app/admin/src/pages/AiLogs.tsx) |
| [`POST /api/v1/ai/summary`](../app/start/src/routes/api/v1/ai/$action.ts) | 生成摘要 | 管理员 | JSON | [后台·PostCreate.tsx](../app/admin/src/pages/PostCreate.tsx)、[后台·PostEdit.tsx](../app/admin/src/pages/PostEdit.tsx) |
| [`POST /api/v1/ai/tags`](../app/start/src/routes/api/v1/ai/$action.ts) | 建议标签 | 管理员 | JSON | [后台·PostCreate.tsx](../app/admin/src/pages/PostCreate.tsx)、[后台·PostEdit.tsx](../app/admin/src/pages/PostEdit.tsx) |
| [`POST /api/v1/ai/test`](../app/start/src/routes/api/v1/ai/$action.ts) | 验证提供商 | 管理员 | JSON | [后台·AiSettings.tsx](../app/admin/src/pages/AiSettings.tsx) |

## 作者工作区（29）

| 操作与实现 | 用途 | 访问条件 | 契约 | 调用位置 |
|---|---|---|---|---|
| [`GET /api/v1/author/categories`](../app/start/src/routes/api/v1/author/categories.ts) | 选择作者稿件可用的分类 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/comments`](../app/start/src/routes/api/v1/author/comments.ts) | 浏览文章和说说评论，按待办或审核状态筛选 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/comments/{kind}/{id}`](../app/start/src/routes/api/v1/author/comments/$kind/$id.ts) | 读取评论、拟回复、版本与通知结果 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`POST /api/v1/author/comments/{kind}/{id}/commit`](../app/start/src/routes/api/v1/author/comments/$kind/$id/commit.ts) | 按作者的设备确认执行一次评论操作 | 仅作者设备会话 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`PUT /api/v1/author/comments/{kind}/{id}/draft`](../app/start/src/routes/api/v1/author/comments/$kind/$id/draft.ts) | 保存拟回复或调整个人搁置标记 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`POST /api/v1/author/comments/{kind}/{id}/preview`](../app/start/src/routes/api/v1/author/comments/$kind/$id/preview.ts) | 预览审核、回复或补发通知的具体效果 | 仅作者设备会话 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/devices`](../app/start/src/routes/api/v1/author/devices.ts) | 读取本人设备和最近活动 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`POST /api/v1/author/devices/{id}/revoke`](../app/start/src/routes/api/v1/author/devices/$id/revoke.ts) | 再次验证并撤销指定设备 | 受限作者会话或后台本人 | JSON | [后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/documents`](../app/start/src/routes/api/v1/author/documents.ts) | 筛选文章、说说与工作副本 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/documents/{documentId}`](../app/start/src/routes/api/v1/author/documents/$documentId.ts) | 读工作副本与源版本 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`PUT /api/v1/author/documents/{documentId}`](../app/start/src/routes/api/v1/author/documents/$documentId.ts) | 创建、保存、重新载入或应用工作副本修订 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`POST /api/v1/author/documents/{documentId}/preview`](../app/start/src/routes/api/v1/author/documents/$documentId/preview.ts) | 核对版本并生成五分钟发布确认 | 仅作者设备会话 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`POST /api/v1/author/documents/{documentId}/publish`](../app/start/src/routes/api/v1/author/documents/$documentId/publish.ts) | 确认公开当前版本并返回原文链接 | 仅作者设备会话 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/media`](../app/start/src/routes/api/v1/author/media.ts) | 列出本人图片与本地媒体库 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/media/{id}`](../app/start/src/routes/api/v1/author/media/$id.ts) | 读取本人的私有图片 | 受限作者会话或后台本人 | 其他协议 | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`PUT /api/v1/author/media/{id}`](../app/start/src/routes/api/v1/author/media/$id.ts) | 校正图片方向并保存无定位元数据的私有版本 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`POST /api/v1/author/native/authorize`](../app/start/src/routes/api/v1/author/native/authorize.ts) | 在系统浏览器验证本人并授权客户端 | 登录或找回流程 | JSON | [后台·client.ts](../app/admin/src/author/client.ts) |
| [`POST /api/v1/author/native/token`](../app/start/src/routes/api/v1/author/native/token.ts) | 交换一次性授权码或轮换设备令牌 | 临时凭据 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart) |
| [`GET /api/v1/author/operations/{key}`](../app/start/src/routes/api/v1/author/operations/$key.ts) | 核对本人一次写入的回执 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/overview`](../app/start/src/routes/api/v1/author/overview.ts) | 获取站点最近七个完整自然日、内容库和评论待办摘要 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/runs`](../app/start/src/routes/api/v1/author/runs.ts) | 查一篇稿件最近的校稿任务 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`POST /api/v1/author/runs`](../app/start/src/routes/api/v1/author/runs.ts) | 校对指定选段或接续待答项，返回 AG-UI 事件 | 受限作者会话或后台本人 | 其他协议 | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/runs/{id}`](../app/start/src/routes/api/v1/author/runs/$id.ts) | 读取可恢复的任务状态 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/runs/{id}/events`](../app/start/src/routes/api/v1/author/runs/$id/events.ts) | 按运行游标重读事件 | 受限作者会话或后台本人 | 其他协议 | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/runs/{id}/proposal`](../app/start/src/routes/api/v1/author/runs/$id/proposal.ts) | 查看受权选区的具体差异 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`POST /api/v1/author/runs/{id}/stop`](../app/start/src/routes/api/v1/author/runs/$id/stop.ts) | 停止校稿、废弃待采用的建议 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`GET /api/v1/author/session`](../app/start/src/routes/api/v1/author/session.ts) | 检查本人会话与功能开关 | 受限作者会话或后台本人 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
| [`POST /api/v1/author/session`](../app/start/src/routes/api/v1/author/session.ts) | 验证账号和两步验证，建立浏览器会话 | 登录或找回流程 | JSON | [后台·client.ts](../app/admin/src/author/client.ts) |
| [`DELETE /api/v1/author/session`](../app/start/src/routes/api/v1/author/session.ts) | 结束当前设备会话 | 仅作者设备会话 | JSON | [前台·endpoints.dart](../app/author/lib/api/endpoints.dart)、[后台·client.ts](../app/admin/src/author/client.ts) |
