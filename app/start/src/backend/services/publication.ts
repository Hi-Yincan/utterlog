/**
 * Anonymous post reads, including a second check when a reader follows a link.
 * Use alias p. Bind the site's IANA time zone, never a client-provided clock.
 * published_at is wall time, created_at is an epoch. Legacy pages may lack a date.
 */
export function visiblePost(zoneParam: number) {
  if (!Number.isSafeInteger(zoneParam) || zoneParam < 1) throw new TypeError('Missing site timezone');
  return `p.status = 'publish' and coalesce(p.deleted_at,0)=0 and coalesce(p.password,'')=''
    and coalesce(p.meta->>'visibility','public')='public'
    and (p.type<>'post' or p.id>0)
    and case when p.published_at is null then coalesce(p.created_at,0)<=extract(epoch from now())
      else p.published_at <= (now() at time zone $${zoneParam}) end`;
}
