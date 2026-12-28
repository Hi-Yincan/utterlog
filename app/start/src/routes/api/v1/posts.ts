import { AuthorError } from '@backend/author/domain';
import { createFileRoute } from '@tanstack/react-router';
import { authenticateRequest } from '@backend/auth/session';
import { listPosts } from '@backend/public-read';
import { createPost, PostServiceError } from '@backend/services/posts';
import { apiFail, apiOk, apiPaginated, withAdmin } from '../../../server/http';
import { postListOptions } from '../../../server/list-queries';

export const Route = createFileRoute('/api/v1/posts')({
  server: { handlers: { GET: async ({ request }) => {
    const query = new URL(request.url).searchParams;
    const session = await authenticateRequest(request).catch(() => null);
    // 只有管理员能看草稿 —— 「登录过」不等于「管理员」。
    const isAdmin = session?.role === 'admin';
    const result = await listPosts(postListOptions(query, isAdmin));
    return apiPaginated(result.data, result.meta);
  }, POST: ({ request }) => withAdmin(request, async (session) => {
    try {
      const body = await request.json().catch(() => ({})) as Record<string, unknown>;
      return apiOk({ id: await createPost(body, session.userId) });
    } catch (error) {
      if (error instanceof PostServiceError || error instanceof AuthorError) return apiFail(error.status, error.code, error.message);
      throw error;
    }
  }) } },
});
