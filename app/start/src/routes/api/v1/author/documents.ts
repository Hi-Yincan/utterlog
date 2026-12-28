import { createFileRoute } from '@tanstack/react-router';
import { library } from '../../../../server/author';

export const Route = createFileRoute('/api/v1/author/documents')({
  server: { handlers: {
    GET: ({ request }) => library(request),
  } },
});
