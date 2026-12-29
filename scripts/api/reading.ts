/**
 * Deliberately independent of the repository-wide audit. Only hand-selected anonymous GETs
 * feed the public page and download. Never serialise a filtered copy of the private spec.
 */
import { z } from 'zod';
import { articleFilters, listQuery, pageQuery } from '../../app/shared/api/reading';
import {
  array, boolean, envelopeSchemas, integer, jsonResponse, nullable, object, pathParam, query,
  ref, string, success, type Parameters, type Schema,
} from './openapi';

const field = (schema: Schema, description: string) => ({ ...schema, description });
const createdAt = field(nullable('integer'), '创建时间，Unix 时间戳，单位为秒');
const taxonomy = object({
  id: field(integer, '分类或标签的 ID'),
  name: field(string, '显示名称'),
  slug: field(string, '可用于筛选文章的别名'),
  type: field({ type: 'string', enum: ['category', 'tag'] }, 'category 表示分类，tag 表示标签'),
  icon: field(nullable('string'), '图标'),
  color: field(nullable('string'), '显示颜色'),
  count: field(nullable('integer'), '关联内容数'),
  description: field(nullable('string'), '分类或标签简介'),
}, ['id', 'name', 'slug', 'type']);
const post = {
  id: field(integer, '文章 ID，可用于读取详情'),
  display_id: field(nullable('integer'), '公开编号，可能与 id 不同'),
  title: field(string, '文章标题'),
  slug: field(string, '文章别名，用作路径参数时需做 URL 编码'),
  type: field(string, '内容类型，文章为 post'),
  status: field(string, '发布状态，已发布为 publish'),
  excerpt: field(nullable('string'), '文章摘要'),
  published_at: field(nullable('string'), '发布时间，按站点本地时间表示，不含 UTC 偏移'),
  created_at: createdAt,
  updated_at: field(nullable('integer'), '最近修改时间，Unix 时间戳，单位为秒'),
  cover_url: field(nullable('string'), '封面图地址'),
  view_count: field(nullable('integer'), '文章阅读次数'),
  comment_count: field(nullable('integer'), '文章评论数'),
  categories: field(array(ref('Taxonomy')), '所属分类，条目结构参见分类详情'),
  tags: field(array(ref('Taxonomy')), '关联标签，条目结构参见标签详情'),
};
const postKeys = ['id', 'title', 'slug', 'type', 'status', 'published_at', 'categories', 'tags'];
const schemas = {
  ...envelopeSchemas,
  Taxonomy: taxonomy,
  Post: object(post, postKeys),
  PostDetail: object({ ...post, content: field(nullable('string'), '文章正文') }, [...postKeys, 'content']),
  Moment: object({
    id: field(integer, '说说 ID'),
    content: field(string, '说说正文'),
    images: field({ type: ['array', 'null'], items: string }, '配图地址列表'),
    image_alts: field(array(string), '配图说明，顺序与 images 一致。旧图片可能没有说明'),
    created_at: createdAt,
    is_pinned: field(nullable('boolean'), '是否置顶'),
    like_count: field(integer, '点赞数'),
    comment_count: field(integer, '已通过的说说评论数'),
    liked: field(boolean, '当前访问者是否已点赞'),
  }, ['id', 'content', 'created_at', 'like_count', 'comment_count']),
  Topic: object({
    name: field(string, '话题名称，不含开头的井号'),
    count: field(integer, '近期出现次数'),
  }),
  Archive: object({
    post_count: field(integer, '已发布的文章总数'),
    comment_count: field(integer, '已通过审核的评论总数'),
    word_count: field(integer, '已发布文章的总字数'),
    days: field(integer, '建站天数'),
    total_views: field(integer, '站点总访问量'),
    heatmap: field(array(object({ date: { type: 'string', format: 'date' }, count: integer })),
      '近一年的发文记录。date 为日期，count 为当天的发文数'),
    archives: field(array(object({ year: integer, month: integer, count: integer })),
      '按年月倒序排列。year 和 month 表示年月，count 为当月的发文数'),
  }),
};

const meta = { request_id: '00000000-0000-4000-8000-000000000001', timestamp: '2026-06-12T03:00:00.000Z' };
const category = { id: 3, name: '旅行', slug: 'travel', type: 'category', count: 1 };
const tag = { id: 9, name: '铁路', slug: 'rail', type: 'tag', count: 1 };
const article = {
  id: 42, display_id: 7, title: '沿着海岸线，坐一班慢车', slug: 'coast-by-train',
  type: 'post', status: 'publish', published_at: '2026-06-12T10:30:00',
  excerpt: '过了山洞，海就在窗外。', categories: [category], tags: [tag],
};
const paging = { page: 1, per_page: 5 };
const terms = listQuery.extend({
  search: z.string().optional().describe('在名称、别名与描述中查找'),
  q: z.string().optional().describe('search 的兼容写法'),
});

interface Read {
  path: string;
  operationId: string;
  group: string;
  summary: string;
  description: string;
  parameters: Parameters;
  data: Schema;
  sample: unknown;
  pagination?: 'page' | 'optional';
  notFound?: string;
}

function articleDetail(path: string, operationId: string, summary: string, parameter: Parameters[number]): Read {
  return {
    group: '文章', path, operationId, summary, parameters: [parameter],
    description: '返回已发布文章的正文与分类、标签。请先从文章列表取到实际的标识。内容不存在或不可见时返回 404。',
    data: ref('PostDetail'), sample: { ...article, content: '过了山洞，海就在窗外。' }, notFound: '文章',
  };
}

function taxonomyReads(isTag: boolean): Read[] {
  const name = isTag ? '标签' : '分类';
  const resource = isTag ? 'Tag' : 'Category';
  const path = isTag ? '/tags' : '/categories';
  const sample = isTag ? tag : category;
  const fields = isTag ? terms.extend({
    include_empty: z.boolean().optional().describe('传 true 时也返回空标签，单独传入不会开启分页'),
  }) : terms;
  return [
    {
      group: '分类与标签', path, operationId: isTag ? 'listTags' : 'listCategories',
      summary: `${name}列表`, parameters: query(fields, paging),
      description: (isTag ? '默认只显示有内容的标签。' : '列表包含空分类。')
        + '不传参数时最多返回 500 条，meta 不含分页信息。传 page、per_page、limit、search 或 q 即可开启分页。',
      data: array(ref('Taxonomy')), sample: [sample], pagination: 'optional',
    },
    {
      group: '分类与标签', path: path + '/{id}', operationId: 'get' + resource, summary: `${name}详情`,
      description: `按 ID 读取单个${name}。用返回的 slug 作为文章列表的 ${isTag ? 'tag' : 'category'} 参数，可以查找相关的文章。`,
      parameters: [pathParam('id', name + ' ID', sample.id)], data: ref('Taxonomy'), sample, notFound: name,
    },
  ];
}

const reads: Read[] = [
  {
    group: '文章', path: '/posts', operationId: 'listPosts', summary: '文章列表',
    description: '按发布时间从新到旧读取已发布的文章。列表只含摘要，读取正文请使用详情接口。同一筛选条件下，数字 ID 优先于别名。',
    parameters: query(articleFilters, paging), data: array(ref('Post')), sample: [article], pagination: 'page',
  },
  articleDetail('/posts/{id}', 'getPost', '按 ID 读取', pathParam('id', '文章列表中的 id', article.id)),
  articleDetail('/posts/slug/{slug}', 'getPostBySlug', '按别名读取',
    pathParam('slug', '文章别名。中文等字符需做 URL 编码', article.slug)),
  articleDetail('/posts/by-display-id/{displayId}', 'getPostByDisplayId', '按编号读取',
    pathParam('displayId', '文章的 display_id，与 id 可能不同', article.display_id)),
  ...taxonomyReads(false),
  ...taxonomyReads(true),
  {
    group: '说说', path: '/moments', operationId: 'listMoments', summary: '公开说说',
    description: '先显示置顶的说说，其余按创建时间从新到旧排列。created_at 是以秒为单位的 Unix 时间戳。',
    parameters: query(pageQuery, paging), data: array(ref('Moment')), pagination: 'page',
    sample: [{ id: 1, content: '等一班慢车。#旅行', images: [], image_alts: [], created_at: 1781231400, is_pinned: false,
      like_count: 0, comment_count: 0, liked: false }],
  },
  {
    group: '说说', path: '/moments/recent-tags', operationId: 'listRecentMomentTags', summary: '近期话题',
    description: '统计最近 200 条公开说说中的话题，按出现次数从多到少排列。返回的名称不含井号。',
    parameters: query(z.object({ limit: z.int().min(1).max(20).optional().describe('话题数，默认 8，最多 20') }), { limit: 8 }),
    data: array(ref('Topic')), sample: [{ name: '旅行', count: 1 }],
  },
  {
    group: '归档', path: '/archive/stats', operationId: 'getArchiveStats', summary: '归档统计',
    description: '获取文章数、评论数、总字数、建站天数与访问量。heatmap 按天汇总近一年的发文记录，archives 按年月汇总。',
    parameters: [], data: ref('Archive'), sample: {
      post_count: 1, comment_count: 0, word_count: 10, days: 1, total_views: 1,
      heatmap: [{ date: '2026-06-12', count: 1 }], archives: [{ year: 2026, month: 6, count: 1 }],
    },
  },
];

function describe(r: Read) {
  const sample = { success: true, data: r.sample,
    meta: r.pagination ? { ...meta, ...paging, total: 1, total_pages: 1, has_more: false } : meta };
  const responses: Record<string, ReturnType<typeof jsonResponse>> = {
    200: jsonResponse('成功，示例仅展示常用字段', success(r.data, r.pagination), sample),
  };
  if (r.notFound) {
    responses[404] = jsonResponse('内容不存在或不可见', ref('ApiError'),
      { success: false, error: { code: 'NOT_FOUND', message: r.notFound + ' not found' }, meta });
  }
  return {
    operationId: r.operationId, tags: [r.group], summary: r.summary, description: r.description,
    parameters: r.parameters, responses,
  };
}

export const readingDocument = {
  openapi: '3.1.1',
  info: { title: '博客公开阅读 API', version: '1.0.0',
    description: '通过 GET 请求读取公开内容，无需登录。示例为虚构数据，仅列出常用字段。服务器地址为当前站点根路径。' },
  servers: [{ url: '/' }],
  tags: [...new Set(reads.map(r => r.group))].map(name => ({ name })),
  paths: Object.fromEntries(reads.map(r => [`/api/v1${r.path}`, { get: describe(r) }])),
  components: { schemas },
};

export const publicFile = 'app/shared/api/reading.openapi.json';
export const serialise = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

if (import.meta.main) {
  await Bun.write(publicFile, serialise(readingDocument));
}
