import { createFileRoute } from '@tanstack/react-router';
import { commentsForAuthor } from '../../../../server/author-inbox';

export const Route = createFileRoute('/api/v1/author/comments')({
  server: { handlers: {
    GET: ({ request }) => commentsForAuthor(request),
  } },
});
