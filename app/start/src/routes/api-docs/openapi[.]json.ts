import { createFileRoute } from '@tanstack/react-router';
import reading from '@shared/api/reading.openapi.json';

export const Route = createFileRoute('/api-docs/openapi.json')({
  server: { handlers: {
    GET: () => Response.json(reading, {
      headers: {
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    }),
  } },
});
