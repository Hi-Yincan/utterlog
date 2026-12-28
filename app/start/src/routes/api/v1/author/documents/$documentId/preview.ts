import { createFileRoute } from '@tanstack/react-router';
import { preview } from '../../../../../../server/author-publication';

export const Route = createFileRoute('/api/v1/author/documents/$documentId/preview')({
  server: { handlers: {
    POST: ({ request, params }) => preview(request, params.documentId),
  } },
});
