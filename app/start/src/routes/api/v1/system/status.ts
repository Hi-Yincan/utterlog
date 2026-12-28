import { createFileRoute } from '@tanstack/react-router';
import { authenticateRequest } from '@backend/auth/session';
import { systemStatusPayload } from '@backend/services/dashboard';
import { apiOk } from '../../../../server/http';

export const Route = createFileRoute('/api/v1/system/status')({ server: { handlers: {
  GET: async ({ request }) => {
    // Keep the legacy health probe usable. Only the admin panel needs host and database details.
    const session = await authenticateRequest(request).catch(() => null);
    if (session?.role === 'admin') return apiOk(await systemStatusPayload());
    return apiOk({ status: 'ok', time: new Date().toISOString() });
  },
} } });
