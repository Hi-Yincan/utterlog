import { z } from 'zod';
import { articleFilters } from './reading';

// Input types used by the editors. Import types only in the browser.
// The v1 persistence layer also accepts legacy plugin fields, so don't strip data at runtime.
export const postQuery = articleFilters.extend({
  type: z.string().optional().describe('内容类型，省略或空值时为 post'),
  status: z.string().optional().describe('仅管理员可筛选状态。未登录及普通用户只返回 publish'),
  video_type: z.string().optional(), region: z.string().optional(),
  year: z.string().optional(), genre: z.string().optional(),
});

export const workspaceVersion = z.strictObject({ documentId: z.uuidv4(), revision: z.int().positive() });
export const postInput = z.object({
  work_copy: workspaceVersion.optional().describe('从作者工作副本继续保存时携带，版本不符返回 412'),
  title: z.string(), content: z.string().optional(), excerpt: z.string().optional(),
  slug: z.string().optional(), type: z.string().optional().describe('默认 post'),
  status: z.string().optional().describe('创建时默认 draft。首次转为 publish 后以响应中的 id 为准'),
  cover_url: z.string().optional().describe('更新时省略表示保留，空字符串清空封面'),
  category_ids: z.array(z.int()).optional(), tag_names: z.array(z.string()).optional(),
  allow_comment: z.boolean().optional(),
  password: z.string().optional(), pinned: z.boolean().optional(),
  published_at: z.string().optional().describe('站点本地时间'),
  meta: z.record(z.string(), z.unknown()).optional(),
  episodes: z.array(z.unknown()).optional(), footprints: z.array(z.unknown()).optional(),
});
export const postPatch = postInput.partial();
export type PostListQuery = z.input<typeof postQuery>;
export type PostCreateInput = z.input<typeof postInput>;
export type PostUpdateInput = z.input<typeof postPatch>;

export interface PostSummary {
  id: number;
  title: string;
  type: string;
  status: string;
  slug: string;
  display_id: number;
  published_at: string | null;
  cover_url: string | null;
  excerpt: string | null;
  categories: Array<{ id: number; name: string; slug: string }>;
  tags: Array<{ id: number; name: string; slug: string }>;
  view_count: number;
  comment_count: number;
}
