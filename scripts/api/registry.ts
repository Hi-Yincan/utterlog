import { contentResources, syncPlatforms } from '../../app/shared/api/domains';
import { aiReadActions, aiWriteActions, aiCommentActions } from '../../app/start/src/backend/ai/actions';

/** Every operation needs a purpose and an explicit access decision, even when it has no in-tree caller. */
export const accessLabels = {
  public: '匿名可读', mixed: '公开读，管理员有扩展权限', interaction: '访客交互',
  device: '仅作者设备会话', author: '受限作者会话或后台本人', account: '登录本人', admin: '管理员', login: '登录或找回流程', challenge: '临时凭据',
  owner: '留言编辑凭证', link: '邮件链接', stream: '会话流凭据', passport: '外部身份凭证',
  setup: '安装阶段', sync: '同步站凭证', hook: '外部回调', preflight: '预检',
} as const;
export type Access = keyof typeof accessLabels;
export interface Definition { domain: string; summary: string; access: Access; aliasFor?: string }

export const registry = new Map<string, Definition>();

function area(domain: string) {
  return (method: string, relative: string, summary: string, access: Access = 'admin', aliasFor?: string) => {
    const path = relative.startsWith('/api/') ? relative : '/api/v1/' + relative;
    const key = `${method} ${path}`;
    if (registry.has(key)) throw new Error('重复登记 ' + key);
    registry.set(key, { domain, summary, access, ...(aliasFor ? { aliasFor } : {}) });
  };
}

const identity = area('身份与账号');
identity('POST', 'auth/login', '登录，必要时进入两步验证', 'login');
identity('POST', 'auth/refresh', '换发访问与刷新令牌', 'challenge');
identity('POST', 'auth/logout', '注销账号的既有会话', 'account');
identity('GET', 'auth/me', '核对当前登录身份', 'account');
identity('PUT', 'auth/password', '更改密码并撤销会话', 'account');
identity('POST', 'auth/forgot-password', '申请密码重置邮件', 'login');
identity('POST', 'auth/reset-password', '使用邮件令牌重置密码', 'challenge');
identity('POST', 'auth/totp/setup', '生成两步验证配置', 'account');
identity('POST', 'auth/totp/verify', '确认开启两步验证', 'account');
identity('POST', 'auth/totp/disable', '关闭两步验证', 'account');
identity('POST', 'auth/totp/validate', '完成登录的第二步', 'challenge');
identity('GET', 'auth/passkey/available', '查询通行密钥可用性', 'public');
identity('POST', 'auth/passkey/register/begin', '发起通行密钥注册', 'account');
identity('POST', 'auth/passkey/register/finish', '完成通行密钥注册', 'account');
identity('POST', 'auth/passkey/login/begin', '发起通行密钥登录', 'login');
identity('POST', 'auth/passkey/login/finish', '完成通行密钥登录', 'challenge');
identity('GET', 'passkeys', '列出本人的通行密钥', 'account');
identity('DELETE', 'passkeys/{id}', '移除本人的通行密钥', 'account');
identity('GET', 'profile', '读取个人资料与头像来源', 'account');
identity('PUT', 'profile', '更新个人资料', 'account');
identity('POST', 'profile/send-code', '发送账号验证码', 'account');
identity('POST', 'passport/identify', '识别外部访客身份', 'passport');
identity('GET', 'captcha/challenge', '获取验证码挑战', 'public');
identity('GET', 'captcha/image', '获取验证码图片', 'public');

function records(domain: string, resource: string, name: string) {
  const add = area(domain);
  add('GET', resource, name + '列表', 'mixed');
  add('GET', resource + '/{id}', name + '详情', 'mixed');
  add('POST', resource, '新建' + name);
  add('PUT', resource + '/{id}', '更新' + name);
  add('DELETE', resource + '/{id}', '删除' + name);
}
records('文章与分类', 'posts', '文章或页面');
records('文章与分类', 'categories', '分类');
records('文章与分类', 'tags', '标签');
const articles = area('文章与分类');
articles('GET', 'posts/by-display-id/{displayId}', '按公开编号查询文章', 'mixed');
articles('GET', 'posts/slug/{slug}', '按别名查询文章', 'mixed');
articles('GET', 'posts/{id}/comments', '文章下的公开评论', 'public');
articles('GET', 'posts/{id}/episodes', '读取分集', 'mixed');
articles('GET', 'posts/{id}/navigation', '读取相邻文章与导航', 'public');
articles('GET', 'posts/{id}/on-this-day', '查找往年今日的内容', 'public');

const talk = area('评论与说说');
records('评论与说说', 'moments', '说说');
talk('GET', 'moments/recent-tags', '汇总近期公开话题', 'public');
talk('POST', 'moments/{id}/like', '切换说说点赞', 'interaction');
talk('GET', 'moments/{id}/comments', '读取说说评论', 'public');
talk('POST', 'moments/{id}/comments', '提交说说评论', 'interaction');
talk('GET', 'comments', '读取或筛选文章评论', 'mixed');
talk('POST', 'comments', '提交文章评论', 'interaction');
talk('PUT', 'comments/{id}/edit', '访客修订自己的留言', 'owner');
talk('POST', 'comments/{id}/like', '切换评论点赞', 'interaction');
talk('GET', 'comments/moderate', '打开邮件审核页', 'link');
talk('POST', 'comments/moderate', '确认邮件审核动作', 'link');
talk('GET', 'unsubscribe/comment-reply', '取消回复邮件订阅', 'link');
talk('POST', 'comments/batch', '批量变更评论状态或删除');
talk('GET', 'comments/pending-count', '统计待审与垃圾评论');
talk('GET', 'moment-comments', '审核队列中的说说评论');
talk('PATCH', 'comments/{id}/approve', '通过文章评论');
talk('PATCH', 'comments/{id}', '通过文章评论（旧入口）', 'admin', 'PATCH /api/v1/comments/{id}/approve');
talk('PATCH', 'moment-comments/{id}', '通过说说评论');
for (const [path, name] of [['comments', '文章评论'], ['moment-comments', '说说评论']]) {
  talk('PUT', path + '/{id}', '编辑' + name);
  talk('DELETE', path + '/{id}', '删除' + name);
  talk('POST', path + '/{id}/reply', '以作者身份回复' + name);
}

const resourceNames = {
  albums: '相册', books: '图书', games: '游戏', goods: '好物', links: '友链',
  movies: '影视', music: '歌曲', playlists: '歌单', videos: '视频',
};
for (const resource of contentResources) records('内容库', resource, resourceNames[resource]);
const library = area('内容库');
library('GET', 'public/albums', '公开相册列表', 'public');
library('GET', 'public/albums/{id}', '公开相册及照片分页', 'public');
library('GET', 'albums/{id}/photos', '管理相册中的照片');
library('POST', 'albums/{id}/photos', '将照片加入相册');
library('DELETE', 'albums/{id}/photos/{mediaId}', '从相册移除照片');
library('POST', 'links/apply', '申请友链', 'interaction');
library('POST', 'playlists/import', '导入歌单及歌曲');
library('POST', 'playlists/{id}/songs', '向歌单添加歌曲');
library('DELETE', 'playlists/{id}/songs', '从歌单移除歌曲');
library('GET', 'music/search', '查找音乐记录', 'public');
library('GET', 'music/proxy/{platform}/songs/{id}/{asset}', '读取指定平台的音乐资源', 'public');
library('GET', 'footprints', '公开足迹', 'public');
library('GET', 'admin/footprints', '管理足迹');
library('PUT', 'admin/footprints/{id}', '更新足迹');
library('GET', 'admin/footprints/places', '查询地点');
library('POST', 'admin/footprints/geocode', '解析地理坐标');
library('GET', 'location/reverse', '按坐标查询城市', 'public');
library('GET', 'admin/link-emails', '管理友链关联邮箱');
library('PUT', 'admin/link-emails', '保存友链关联邮箱');
library('POST', 'admin/link-icons', '更新友链图标');

const media = area('媒体');
media('GET', 'media', '查询媒体库');
media('DELETE', 'media/{id}', '删除媒体');
media('GET', 'media/stats', '汇总媒体用量');
media('GET', 'media/exif', '查询公开图片元数据', 'public');
media('GET', 'media/random-cover', '读取内置封面图片', 'public');
media('POST', 'media/upload', '上传媒体文件');
media('POST', 'media/upload-branding', '上传站点标识');
media('POST', 'media/download-url', '从网址导入媒体');
media('POST', 'media/parse', '解析媒体网址');
media('POST', 'media/douban-import', '导入豆瓣条目');
media('POST', 'media/test-connection', '检查存储连接');

const browse = area('阅读与订阅');
for (const [path, summary] of Object.entries({
  owner: '站长公开资料', coding: '代码活动', 'archive/stats': '公开归档统计', 'stats/annual': '年度报告',
  search: '站内检索', 'search/keyword': '匿名查找公开文章的标题与站内阅读路径', feed: '读取订阅内容', 'rss/parse': '解析订阅地址',
  'social/feed-stats': '统计订阅动态', 'social/feed-timeline': '读取订阅时间线',
  'i18n/current': '当前语言', 'i18n/locales': '语言清单', 'i18n/{locale}': '指定语言的翻译',
})) browse('GET', path, summary, 'public');
browse('POST', 'social/fetch-feeds', '触发订阅刷新');
browse('GET', 'social/fetch-feeds/status', '查看订阅刷新进度');
browse('POST', 'search/rebuild', '重建搜索索引');

const stats = area('访问与统计');
stats('GET', 'admin/bootstrap', '后台首页首屏数据');
stats('GET', 'admin/header-counts', '未读通知与待审计数');
stats('GET', 'admin/stats', '后台概览统计');
stats('GET', 'admin/analytics/stats', '原始访问日志规模与访客数');
stats('POST', 'admin/analytics/purge', '清理历史访问日志');
stats('GET', 'analytics', '访问概览');
for (const [action, title] of Object.entries({
  online: '实时在线情况', visitors: '访客列表', logs: '访问日志', posts: '文章阅读排行',
  geoip: 'IP 地理信息', map: '地域分布', breakdown: '分维度统计', growth: '按完整自然日比较两期文章浏览量与采集覆盖',
})) stats('GET', 'analytics/' + action, title);
stats('POST', 'track', '记录浏览', 'interaction');
stats('POST', 'track/duration', '更新停留时长', 'interaction');
stats('GET', 'visitor', '访客资料', 'public');
stats('GET', 'visitor/geo', '访客地理位置', 'public');
stats('GET', 'visitor/weather', '访客天气', 'public');
stats('GET', 'online', '公开在线人数', 'public');

const site = area('站点与扩展');
site('GET', 'options', '前台配置白名单', 'public');
site('GET', 'admin/options', '读取完整后台配置');
site('PUT', 'options', '保存配置项');
site('POST', 'options', '保存配置项（旧入口）', 'admin', 'PUT /api/v1/options');
site('POST', 'options/test-credential', '验证外部服务配置');
site('POST', 'options/test-email', '发送测试邮件');
for (const [path, name] of [['themes', '主题'], ['plugins', '插件']]) {
  site('GET', path, name + '清单');
  site('POST', path + '/upload', '上传' + name);
  site('POST', path + '/{id}/activate', '启用' + name);
  site('DELETE', path + '/{id}', '删除' + name);
}
site('POST', 'plugins/{id}/deactivate', '停用插件');
site('POST', '/api/revalidate', '刷新页面缓存');
site('OPTIONS', '/api/revalidate', '缓存刷新预检', 'preflight');

const setup = area('安装与运维');
setup('GET', 'health', '健康检查', 'public');
setup('GET', 'system/status', '检查服务状态与管理端主机指标', 'mixed');
setup('GET', 'system/update-check', '检查可用更新');
for (const [path, name] of Object.entries({
  version: '版本信息', releases: '发行清单', 'upgrade/status': '升级进度',
})) setup('GET', 'admin/system/' + path, name);
for (const [path, name] of Object.entries({
  upgrade: '发起升级', 'rebuild-stats': '重算统计', 'clear-cache': '清理站点缓存',
  'clear-rss-cache': '清理订阅缓存', 'cleanup-database': '清理数据库',
})) setup('POST', 'admin/system/' + path, name);
setup('GET', 'backup/list', '备份列表');
setup('GET', 'backup/stats', '备份用量');
setup('GET', 'backup/download/{filename}', '下载备份文件');
setup('POST', 'backup/create', '创建备份');
setup('POST', 'backup/import', '导入备份');
setup('DELETE', 'backup/{filename}', '删除备份');
setup('GET', 'setup/status', '读取配置阶段', 'setup');
setup('POST', 'setup/test-db', '安装前检查数据库', 'setup');
setup('POST', 'setup/save', '首次保存运行配置', 'setup');
setup('GET', 'install/status', '读取安装状态', 'setup');
setup('POST', 'install/create-admin', '建立首个管理员', 'setup');
setup('POST', 'install/finish', '完成安装', 'setup');
setup('POST', 'csp-report', '接收浏览器 CSP 报告', 'interaction');

const external = area('同步与通知');
for (const platform of syncPlatforms) {
  const root = 'admin/sync/' + platform;
  const label = platform === 'wordpress' ? 'WordPress' : 'Typecho';
  external('POST', 'import/' + platform, '导入 ' + label);
  external('GET', root + '/jobs', label + ' 同步任务');
  external('GET', root + '/sites', label + ' 来源站');
  external('POST', root + '/sites', '登记 ' + label + ' 来源站');
  external('DELETE', root + '/sites/{uuid}', '移除 ' + label + ' 来源站');
  for (const [action, title] of Object.entries({
    ping: '测试连接', start: '创建任务', batch: '发送批次', finish: '结束传输', rollback: '回滚任务',
  })) external('POST', 'sync/' + platform + '/' + action, label + ' ' + title, 'sync');
  for (const method of ['GET', 'POST']) {
    external(method, 'sync/' + platform + '/job/{id}/status', label + ' 同步进度', 'sync');
  }
}
external('GET', 'notifications', '通知列表');
external('GET', 'notifications/unread-count', '未读通知数');
external('DELETE', 'notifications/{id}', '删除通知');
external('POST', 'notifications/{id}/read', '标记通知已读');
external('POST', 'notifications/read-all', '全部标记已读');
external('GET', 'notifications/stream', '实时通知流', 'stream');
external('POST', 'telegram/webhook', '接收 Telegram 回调', 'hook');
external('POST', 'telegram/get-chat-id', '获取 Telegram 对话 ID');
external('POST', 'telegram/setup-webhook', '设置 Telegram 回调');
external('POST', 'telegram/test', '发送 Telegram 测试消息');
external('GET', 'wechat/status', '微信连接状态');
external('POST', 'wechat/test', '发送微信测试消息');
external('POST', 'wechat/inbound', '接收微信回调', 'hook');

const ai = area('AI');
const aiLabels = {
  logs: '调用日志', stats: '调用统计', 'batch-status': '批处理状态',
  test: '验证提供商', 'generate-image': '生成图片', cover: '生成封面', slug: '建议别名',
  summary: '生成摘要', tags: '建议标签', format: '整理格式', query: '提交查询',
  'batch-questions': '批量生成问题', 'batch-summary': '批量生成摘要', 'batch-all': '批量处理文章',
  'batch-delete': '删除批处理结果', 'batch-stop': '停止批处理',
};
for (const action of aiReadActions) ai('GET', 'ai/' + action, aiLabels[action]);
for (const action of aiWriteActions) ai('POST', 'ai/' + action, aiLabels[action]);
ai('GET', 'ai/providers', '列出模型提供商');
ai('POST', 'ai/providers', '保存模型提供商');
ai('DELETE', 'ai/providers/{id}', '删除模型提供商');
ai('GET', 'admin/ai-comments', 'AI 评论队列');
ai('DELETE', 'admin/ai-comments/{id}', '删除队列项');
for (const action of aiCommentActions) {
  ai('POST', 'admin/ai-comments/{id}/' + action,
    { approve: '通过 AI 回复', reject: '拒绝 AI 回复', regenerate: '重新生成 AI 回复' }[action]);
}

const author = area('作者工作区');
author('POST', 'author/session', '验证账号和两步验证，建立浏览器会话', 'login');
author('POST', 'author/native/authorize', '在系统浏览器验证本人并授权客户端', 'login');
author('POST', 'author/native/token', '交换一次性授权码或轮换设备令牌', 'challenge');
author('GET', 'author/session', '检查本人会话与功能开关', 'author');
author('DELETE', 'author/session', '结束当前设备会话', 'device');
author('GET', 'author/devices', '读取本人设备和最近活动', 'author');
author('POST', 'author/devices/{id}/revoke', '再次验证并撤销指定设备', 'author');
author('GET', 'author/operations/{key}', '核对本人一次写入的回执', 'author');
author('GET', 'author/documents', '筛选文章、说说与工作副本', 'author');
author('GET', 'author/documents/{documentId}', '读工作副本与源版本', 'author');
author('PUT', 'author/documents/{documentId}', '创建、保存、重新载入或应用工作副本修订', 'author');
author('GET', 'author/overview', '获取站点最近七个完整自然日、内容库和评论待办摘要', 'author');
author('GET', 'author/comments', '浏览文章和说说评论，按待办或审核状态筛选', 'author');
author('GET', 'author/comments/{kind}/{id}', '读取评论、拟回复、版本与通知结果', 'author');
author('PUT', 'author/comments/{kind}/{id}/draft', '保存拟回复或调整个人搁置标记', 'author');
author('POST', 'author/comments/{kind}/{id}/preview', '预览审核、回复或补发通知的具体效果', 'device');
author('POST', 'author/comments/{kind}/{id}/commit', '按作者的设备确认执行一次评论操作', 'device');
author('GET', 'author/categories', '选择作者稿件可用的分类', 'author');
author('GET', 'author/media', '列出本人图片与本地媒体库', 'author');
author('GET', 'author/media/{id}', '读取本人的私有图片', 'author');
author('PUT', 'author/media/{id}', '校正图片方向并保存无定位元数据的私有版本', 'author');
browse('GET', 'pictures/{id}', '读取公开文章或说说仍在引用的图片', 'public');
author('POST', 'author/documents/{documentId}/preview', '核对版本并生成五分钟发布确认', 'device');
author('POST', 'author/documents/{documentId}/publish', '确认公开当前版本并返回原文链接', 'device');
author('POST', 'author/runs', '校对指定选段或接续待答项，返回 AG-UI 事件', 'author');
author('GET', 'author/runs', '查一篇稿件最近的校稿任务', 'author');
author('GET', 'author/runs/{id}', '读取可恢复的任务状态', 'author');
author('GET', 'author/runs/{id}/events', '按运行游标重读事件', 'author');
author('GET', 'author/runs/{id}/proposal', '查看受权选区的具体差异', 'author');
author('POST', 'author/runs/{id}/stop', '停止校稿、废弃待采用的建议', 'author');
