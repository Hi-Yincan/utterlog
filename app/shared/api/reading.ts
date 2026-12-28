import { z } from 'zod';

// Anonymous queries shared with the public reading guide. No account or author fields here.
export const pageQuery = z.object({
  page: z.int().min(1).optional().describe('页码，默认从 1 开始'),
  per_page: z.int().min(1).max(500).optional().describe('每页条数，分页时默认 20，最多 500'),
});

export const listQuery = pageQuery.extend({
  limit: pageQuery.shape.per_page.describe('兼容参数，优先使用 per_page'),
  search: z.string().optional().describe('关键词'),
});

export const articleFilters = listQuery.extend({
  search: z.string().optional().describe('按标题与正文检索，未命中时尝试子串搜索'),
  category: z.string().optional().describe('分类别名'),
  category_id: z.int().positive().optional().describe('分类 ID'),
  tag: z.string().optional().describe('标签别名'),
  tag_id: z.int().positive().optional().describe('标签 ID'),
  order_by: z.enum(['published_at', 'created_at', 'updated_at', 'id', 'display_id', 'view_count', 'comment_count', 'title', 'random'])
    .optional().describe('排序字段，默认 published_at'),
  order: z.enum(['asc', 'desc']).optional().describe('排序方向，默认 desc'),
});
