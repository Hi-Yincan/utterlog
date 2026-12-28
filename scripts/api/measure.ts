import { config } from '../../app/start/src/backend/config';
import { sql } from '../../app/start/src/backend/db/client';
import { adminStatsPayload, adminDashboardPayload } from '../../app/start/src/backend/services/dashboard';
import { adminAnalyticsStatsPayload } from '../../app/start/src/backend/services/analytics-maintenance';
import { adminCommentPendingCounts } from '../../app/start/src/backend/services/comments';
import { listContentRecords } from '../../app/start/src/backend/services/content-records';
import { listMetaRecords } from '../../app/start/src/backend/services/metas';
import { archiveStatsPayload, listPublicContent } from '../../app/start/src/backend/public-read';

// Developer-only measurement of the same business functions called by routes and SSR.
// Count driver calls without retaining statements, bound values or response contents.
const actions: Record<string, () => Promise<unknown>> = {
  'GET admin/stats': adminStatsPayload,
  'GET admin/bootstrap': adminDashboardPayload,
  'GET archive/stats': archiveStatsPayload,
  'GET admin/analytics/stats': adminAnalyticsStatsPayload,
  'GET comments/pending-count': adminCommentPendingCounts,
  'GET books': () => listContentRecords('books'),
  'GET books (admin)': () => listContentRecords('books', { authed: true }),
  'GET links': () => listContentRecords('links'),
  'SSR links': () => listPublicContent('links'),
  'GET tags (picker)': () => listMetaRecords('tag', { paginated: false, perPage: 500 }),
};

async function measure() {
  if (!['127.0.0.1', 'localhost', '::1'].includes(config.dbHost) || !/_test$/.test(config.dbName)) {
    throw new Error('只允许已初始化的本机临时库，DB_NAME 须以 _test 结尾。');
  }
  const [db] = await sql`select current_database() as name, to_regclass(${config.dbPrefix + 'posts'}) as posts`;
  if (!db?.posts || db.name !== config.dbName) throw new Error('测试库未初始化或库名不一致。');
  const unsafe = sql.unsafe;
  let calls = 0;
  sql.unsafe = new Proxy(unsafe, {
    apply(target, receiver, args) {
      calls++;
      return Reflect.apply(target, receiver, args);
    },
  });
  try {
    console.log('Operation\tSQL calls\tService JSON bytes');
    for (const [name, run] of Object.entries(actions)) {
      await run();
      calls = 0;
      const payload = await run();
      console.log(`${name}\t${calls}\t${Buffer.byteLength(JSON.stringify(payload))}`);
    }
  } finally {
    sql.unsafe = unsafe;
  }
}
try {
  await measure();
} catch (err) {
  console.error(err instanceof Error ? err.message : '无法完成测量');
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 3 });
}
