import { createFileRoute } from '@tanstack/react-router';
import { categoriesForAuthor } from '../../../../server/author-publication';

export const Route = createFileRoute('/api/v1/author/categories')({
  server: { handlers: {
    GET: ({ request }) => categoriesForAuthor(request),
  } },
});
