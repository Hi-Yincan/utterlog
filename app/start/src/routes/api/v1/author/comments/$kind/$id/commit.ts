import { createFileRoute } from '@tanstack/react-router';
import { commitCommentDecision } from '../../../../../../../server/author-inbox';

export const Route = createFileRoute('/api/v1/author/comments/$kind/$id/commit')({
  server: { handlers: {
    POST: ({ request, params }) => commitCommentDecision(request, params.kind, params.id),
  } },
});
