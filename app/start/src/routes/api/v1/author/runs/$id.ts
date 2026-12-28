import { createFileRoute } from '@tanstack/react-router';
import { status } from '../../../../../server/author-runs';

export const Route = createFileRoute('/api/v1/author/runs/$id')({
  server: { handlers: {
    GET: ({ request, params }) => status(request, params.id),
  } },
});
