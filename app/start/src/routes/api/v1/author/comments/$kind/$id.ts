import { createFileRoute } from '@tanstack/react-router';
import { commentForAuthor } from '../../../../../../server/author-inbox';

export const Route = createFileRoute('/api/v1/author/comments/$kind/$id')({
  server: { handlers: {
    GET: ({ request, params }) => commentForAuthor(request, params.kind, params.id),
  } },
});
