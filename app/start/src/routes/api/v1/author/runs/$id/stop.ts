import { createFileRoute } from '@tanstack/react-router';
import { stop } from '../../../../../../server/author-runs';

export const Route = createFileRoute('/api/v1/author/runs/$id/stop')({
  server: { handlers: {
    POST: ({ request, params }) => stop(request, params.id),
  } },
});
