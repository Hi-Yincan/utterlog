import { createFileRoute } from '@tanstack/react-router';
import { findOperation } from '../../../../../server/author';

export const Route = createFileRoute('/api/v1/author/operations/$key')({
  server: { handlers: {
    GET: ({ request, params }) => findOperation(request, params.key),
  } },
});
