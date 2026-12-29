import { createFileRoute } from '@tanstack/react-router';
import { exchangeAppToken } from '../../../../../server/author';

export const Route = createFileRoute('/api/v1/author/native/token')({
  server: { handlers: {
    POST: ({ request }) => exchangeAppToken(request),
  } },
});
