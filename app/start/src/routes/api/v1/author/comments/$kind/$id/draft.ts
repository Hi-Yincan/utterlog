import { createFileRoute } from '@tanstack/react-router';
import { saveCommentTask } from '../../../../../../../server/author-inbox';

export const Route = createFileRoute('/api/v1/author/comments/$kind/$id/draft')({
  server: { handlers: {
    PUT: ({ request, params }) => saveCommentTask(request, params.kind, params.id),
  } },
});
