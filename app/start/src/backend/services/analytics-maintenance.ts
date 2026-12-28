import { botSqlPattern } from '../bot-detect';
import { table } from '../config';
import { one } from '../db/helpers';
import { execChanged } from '../db/result';

export async function adminAnalyticsStatsPayload() {
  // Use one snapshot for every count. Raw logs can change between independent statements.
  const row = await one<{ total: string; bots: string; visitors: string; oldest: string }>(
    `select count(*)::text as total,
            count(*) filter (where ${botSqlPattern})::text as bots,
            count(distinct coalesce(nullif(visitor_id,''), ip))::text as visitors,
            coalesce(min(created_at), 0)::text as oldest
     from ${table('access_logs')}`,
  ).catch(() => null);
  const total = Number(row?.total || 0);
  const bots = Number(row?.bots || 0);
  return {
    total_rows: total, bot_rows: bots, real_rows: Math.max(0, total - bots),
    unique_visitors: Number(row?.visitors || 0), oldest_ts: Number(row?.oldest || 0),
  };
}

export async function purgeAnalytics({ bots, duplicates, olderThanDays }: {
  bots: boolean; duplicates: boolean; olderThanDays: number;
}) {
  const result = { bots_deleted: 0, duplicates_deleted: 0, aged_deleted: 0 };
  if (bots) {
    result.bots_deleted = await execChanged(`delete from ${table('access_logs')} where ${botSqlPattern}`);
  }
  if (duplicates) {
    result.duplicates_deleted = await execChanged(
      `delete from ${table('access_logs')} where id in (
        select id from (
          select id, row_number() over (
            partition by path, coalesce(nullif(visitor_id,''), ip), (created_at / 30)
            order by created_at asc, id asc
          ) as rn from ${table('access_logs')}
        ) ranked where rn > 1
      )`,
    );
    result.duplicates_deleted += await execChanged(
      `delete from ${table('access_logs')} a
       where coalesce(a.visitor_id,'') = '' and coalesce(a.fingerprint,'') = ''
         and a.user_agent is not null and length(a.user_agent) >= 15 and not (${botSqlPattern})
         and exists (
           select 1 from ${table('access_logs')} b
           where b.path = a.path and b.ip = a.ip and b.visitor_id is not null and b.visitor_id != ''
             and b.created_at between a.created_at - 30 and a.created_at + 30
         )`,
    );
  }
  if (Number.isFinite(olderThanDays) && olderThanDays > 0) {
    result.aged_deleted = await execChanged(
      `delete from ${table('access_logs')} where created_at < extract(epoch from now() - ($1 * interval '1 day'))::bigint`,
      [olderThanDays],
    );
  }
  return result;
}
