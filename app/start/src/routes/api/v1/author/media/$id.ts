import { createFileRoute } from '@tanstack/react-router';
import { getPicture, receivePicture } from '../../../../../server/author-pictures';

export const Route = createFileRoute('/api/v1/author/media/$id')({
  server: { handlers: {
    GET: ({ request, params }) => getPicture(request, params.id),
    PUT: ({ request, params }) => receivePicture(request, params.id),
  } },
});
