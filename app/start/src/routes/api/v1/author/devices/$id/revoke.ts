import { createFileRoute } from '@tanstack/react-router';
import { removeDevice } from '../../../../../../server/author';

export const Route = createFileRoute('/api/v1/author/devices/$id/revoke')({
  server: { handlers: {
    POST: ({ request, params }) => removeDevice(request, params.id),
  } },
});
