import { createFileRoute } from '@tanstack/react-router';
import { authorizeApp } from '../../../../../server/author';

export const Route = createFileRoute('/api/v1/author/native/authorize')({
  server: { handlers: {
    POST: ({ request }) => authorizeApp(request),
  } },
});
