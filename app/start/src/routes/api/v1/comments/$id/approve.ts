import { createFileRoute } from '@tanstack/react-router';
import { approveCommentResponse } from '../../../../../server/comment-approval';
import { withAdmin } from '../../../../../server/http';

export const Route = createFileRoute('/api/v1/comments/$id/approve')({
  server: { handlers: {
    PATCH: ({ request, params }) => withAdmin(request, () => approveCommentResponse(params.id)),
  } },
});
