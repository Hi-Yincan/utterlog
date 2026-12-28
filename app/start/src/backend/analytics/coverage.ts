import { table } from '../config';
import { exec, nowUnix } from '../db/helpers';
import { siteTimeZone } from '../services/options';

export const observeCoverage = () => process.env.AUTHOR_METRICS === '1' || process.env.AUTHOR_WORKSPACE === '1';

// The absence of an article bucket does not prove zero traffic. Keep an independent, bounded
// observation of successful DB connectivity for each minute. Mark known tracking failures.
// This measures collection availability only, never unique people or the reach of a client script.
let pendingFailure: number | null = null;
export async function recordMinute(timestamp = nowUnix(), failed = false, zone?: string) {
  const minute = Math.floor(timestamp / 60);
  const tz = zone || await siteTimeZone();
  await exec(`insert into ${table('author_metric_days')} as m (day,zone,first_minute,last_minute,samples,failed)
      values ((to_timestamp($1::bigint * 60) at time zone $2)::date,$2,$1,$1,1,$3)
      on conflict (day,zone) do update
      set last_minute=greatest(m.last_minute,excluded.last_minute),
          samples=m.samples+case when excluded.last_minute>m.last_minute then 1 else 0 end,
          failed=m.failed or excluded.failed
      where excluded.last_minute>m.last_minute or excluded.failed`,[minute,tz,failed]);
}

export function noteTrackingFailure(time: number) {
  if (!observeCoverage()) return;
  pendingFailure = time;
  void recordMinute(time,true).catch(()=>{ /* Next heartbeat retries once DB access returns. */ });
}

export function startCoverage() {
  if (!observeCoverage()) return;
  const tick = async () => {
    if (pendingFailure !== null) {
      const failed = pendingFailure;
      await recordMinute(failed,true);
      if (pendingFailure === failed) pendingFailure = null;
    }
    await recordMinute();
  };
  const run = () => { void tick().catch(()=>{ pendingFailure ??= nowUnix(); }); };
  run();
  setInterval(run, 45_000).unref();
}

// Use both local midnights. A calendar day can contain 23 or 25 hours.
export const observedDay = `(not m.failed
  and m.first_minute=extract(epoch from (m.day::timestamp at time zone m.zone))/60
  and m.last_minute=extract(epoch from ((m.day+1)::timestamp at time zone m.zone))/60-1
  and m.samples=m.last_minute-m.first_minute+1)`;
