import { createFileRoute } from '@tanstack/react-router';
import { session, login, logout } from '../../../../server/author';

export const Route = createFileRoute('/api/v1/author/session')({
  server: { handlers: {
    GET: ({ request }) => session(request),
    POST: ({ request }) => login(request),
    DELETE: ({ request }) => logout(request),
  } },
});
