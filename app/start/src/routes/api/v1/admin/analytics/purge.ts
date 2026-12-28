import { createFileRoute } from '@tanstack/react-router';
import { purgeAnalytics } from '@backend/services/analytics-maintenance';
import { apiOk, withAdmin } from '../../../../../server/http';

export const Route = createFileRoute('/api/v1/admin/analytics/purge')({ server: { handlers: {
  POST: ({ request }) => withAdmin(request, async () => {
    const query = new URL(request.url).searchParams;
    return apiOk(await purgeAnalytics({
      bots: query.get('bots') !== '0',
      duplicates: query.get('duplicates') !== '0',
      olderThanDays: Number(query.get('older_than_days') || 0),
    }));
  }),
} } });
