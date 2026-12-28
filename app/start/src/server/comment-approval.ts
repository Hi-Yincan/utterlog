import { approveAdminComment } from '@backend/services/comments';
import { apiFail, apiOk } from './http';

export function commentId(value: string) {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

/** Both PATCH spellings require withAdmin at the route. */
export async function approveCommentResponse(raw: string) {
  const id = commentId(raw);
  if (!id) return apiFail(400, 'BAD_REQUEST', '无效的评论 ID');
  const updated = await approveAdminComment(id);
  return updated ? apiOk(updated) : apiFail(404, 'NOT_FOUND', '评论不存在');
}
