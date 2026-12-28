import { createFileRoute } from '@tanstack/react-router';
import { events } from '../../../../../../server/author-runs';

export const Route = createFileRoute('/api/v1/author/runs/$id/events')({
  server: { handlers: {
    GET: ({ request, params }) => events(request, params.id),
  } },
});
