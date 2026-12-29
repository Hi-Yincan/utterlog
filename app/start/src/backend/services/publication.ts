/**
 * Public article visibility, rechecked both for reader links and analytics.
 * Use alias p. Bind the site's IANA time zone, never a client-provided clock.
 * published_at is wall time, created_at is an epoch. Legacy pages may lack a date.
 * Reports use an exclusive site-local midnight rather than the current instant.
 */
export function visiblePost(zoneParam: number, beforeDayParam?: number) {
  if (!Number.isSafeInteger(zoneParam) || zoneParam < 1) throw new TypeError('Missing site timezone');
  if (beforeDayParam !== undefined && (!Number.isSafeInteger(beforeDayParam) || beforeDayParam < 1)) {
    throw new TypeError('Missing report boundary');
  }
  const deadline = beforeDayParam === undefined ? null : `$${beforeDayParam}::date::timestamp`;
  const zone = `$${zoneParam}`;
  const wall = deadline ? `< ${deadline}` : `<= (now() at time zone ${zone})`;
  const epoch = deadline ? `< extract(epoch from (${deadline} at time zone ${zone}))` : '<= extract(epoch from now())';
  return `p.status = 'publish' and coalesce(p.deleted_at,0)=0 and coalesce(p.password,'')=''
    and coalesce(p.meta->>'visibility','public')='public'
    and (p.type<>'post' or p.id>0)
    and case when p.published_at is null then coalesce(p.created_at,0) ${epoch}
      else p.published_at ${wall} end`;
}
