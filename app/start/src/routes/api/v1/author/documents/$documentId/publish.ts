import { createFileRoute } from '@tanstack/react-router';
import { publish } from '../../../../../../server/author-publication';

export const Route = createFileRoute('/api/v1/author/documents/$documentId/publish')({
  server: { handlers: {
    POST: ({ request, params }) => publish(request, params.documentId),
  } },
});
