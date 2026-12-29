import { table } from './config';

// Both queries use m as the outer moment. Keep private moderation states out
// of public counts, including when opening a single, older publication.
export const MOMENT_COUNTS = `
  (select count(*)::integer from ${table('moment_likes')} ml where ml.moment_id = m.id) as like_count,
  (select count(*)::integer from ${table('moment_comments')} mc where mc.moment_id = m.id and mc.status = 'approved') as comment_count`;
