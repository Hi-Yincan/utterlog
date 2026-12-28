import { createFileRoute } from '@tanstack/react-router';
import { publicPhoto } from '../../../../server/author-pictures';

export const Route = createFileRoute('/api/v1/pictures/$id')({
  server: { handlers: {
    GET: ({ request, params }) => publicPhoto(request, params.id),
  } },
});
