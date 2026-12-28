import { createFileRoute } from '@tanstack/react-router';
import { mediaList } from '../../../../server/author-pictures';

export const Route = createFileRoute('/api/v1/author/media')({
  server: { handlers: {
    GET: ({ request }) => mediaList(request),
  } },
});
