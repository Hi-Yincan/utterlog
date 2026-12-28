import { createFileRoute } from '@tanstack/react-router';
import { listDevices } from '../../../../server/author';

export const Route = createFileRoute('/api/v1/author/devices')({
  server: { handlers: {
    GET: ({ request }) => listDevices(request),
  } },
});
