import { createFileRoute } from '@tanstack/react-router';
import { getDocument, saveDocument } from '../../../../../server/author';

export const Route = createFileRoute('/api/v1/author/documents/$documentId')({
  server: { handlers: {
    GET: ({ request, params }) => getDocument(request, params.documentId),
    PUT: ({ request, params }) => saveDocument(request, params.documentId),
  } },
});
