import { createFileRoute } from '@tanstack/react-router';
import { siteOverview } from '../../../../server/author-inbox';

export const Route = createFileRoute('/api/v1/author/overview')({
  server: { handlers: {
    GET: ({ request }) => siteOverview(request),
  } },
});
