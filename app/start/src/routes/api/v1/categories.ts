import { createFileRoute } from '@tanstack/react-router';
import { authenticateRequest } from '@backend/auth/session';
import { listMetaRecords, saveMetaRecord } from '@backend/services/metas';
import { apiOk, apiPaginated, withAdmin } from '../../../server/http';
import { metaListOptions } from '../../../server/list-queries';

export const Route = createFileRoute('/api/v1/categories')({
  server: { handlers: {
    GET: async ({ request }) => {
      const query = new URL(request.url).searchParams;
      // 同步来源标识只给管理员看：后台的分类标签管理要看得见来源站点。
      const session = await authenticateRequest(request).catch(() => null);
      const isAdmin = session?.role === 'admin';
      const options = metaListOptions(query, 'category', isAdmin);
      const result = await listMetaRecords('category', options);
      return result.meta ? apiPaginated(result.rows, result.meta) : apiOk(result.rows);
    },
    POST: ({ request }) => withAdmin(request, async () => {
      const id = await saveMetaRecord('category', await request.json().catch(() => ({})));
      return apiOk({ id });
    }),
  } },
});
