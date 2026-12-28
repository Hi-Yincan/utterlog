import { createFileRoute } from '@tanstack/react-router';
import { proposal } from '../../../../../../server/author-runs';

export const Route = createFileRoute('/api/v1/author/runs/$id/proposal')({
  server: { handlers: {
    GET: ({ request, params }) => proposal(request, params.id),
  } },
});
