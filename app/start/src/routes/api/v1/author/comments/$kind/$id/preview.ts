import { createFileRoute } from '@tanstack/react-router';
import { previewCommentDecision } from '../../../../../../../server/author-inbox';

export const Route = createFileRoute('/api/v1/author/comments/$kind/$id/preview')({
  server: { handlers: {
    POST: ({ request, params }) => previewCommentDecision(request, params.kind, params.id),
  } },
});
