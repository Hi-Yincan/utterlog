import { createFileRoute } from '@tanstack/react-router';
import { list, run } from '../../../../server/author-runs';

export const Route = createFileRoute('/api/v1/author/runs')({
  server: { handlers: {
    GET: ({ request }) => list(request),
    POST: ({ request }) => run(request),
  } },
});
