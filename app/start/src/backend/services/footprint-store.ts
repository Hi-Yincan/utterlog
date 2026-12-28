import { visiblePost } from './publication';
import { siteTimeZone } from './options';
import { runnerOne, type QueryRunner } from '../db/runner';
import { table } from '../config';
import { many, nowUnix } from '../db/helpers';
import { simpleSlug } from './record-values';

export type FootprintFilters = { city?: string; country?: string; route?: string; keyword?: string; signal?: AbortSignal };

export async function readFootprints(filters: FootprintFilters, scope: 'public' | 'admin') {
  const where = [`p.type = 'post'`];
  const params: unknown[] = [];
  if (scope === 'public') {
    params.push(await siteTimeZone());
    where.push(visiblePost(1),'pf.place_id is not null');
  }
  const addIlike = (sql: string, value: string | undefined) => {
    const term = String(value || '').trim();
    if (!term) return;
    params.push(`%${term}%`);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  addIlike(`coalesce(fp.city_name,'') ilike ?`, filters.city);
  addIlike(`(coalesce(fp.country_name,'') ilike ? or coalesce(fp.country_code,'') ilike ?)`, filters.country);
  addIlike(`fr.name ilike ?`, filters.route);
  addIlike(
    `(coalesce(fp.city_name,'') ilike ? or coalesce(fp.country_name,'') ilike ? or coalesce(fp.country_code,'') ilike ?)`,
    filters.keyword,
  );
  return many<Record<string, unknown>>(
    `select pf.id, pf.post_id, p.status, p.title, p.slug, p.cover_url, p.display_id, p.created_at,
            pf.visited_at, pf.route_order, coalesce(pf.keywords,'') as keywords,
            coalesce(fp.id,0) as place_id, coalesce(fp.country_name,'') as country_name,
            coalesce(fp.country_code,'') as country_code, coalesce(fp.city_name,'') as city_name,
            fp.latitude, fp.longitude, coalesce(fr.id,0) as route_id, coalesce(fr.name,'') as route_name
     from ${table('post_footprints')} pf
     join ${table('posts')} p on p.id = pf.post_id
     left join ${table('footprint_places')} fp on fp.id = pf.place_id
     left join ${table('footprint_routes')} fr on fr.id = pf.route_id
     where ${where.join(' and ')}
     order by coalesce(nullif(pf.visited_at,0), p.created_at) desc, pf.id desc
     limit 200`,
    params,
    filters.signal,
  ).catch(() => []);
}

function numberOrNull(value: unknown) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseVisitedAt(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value);
  const text = String(value || '').trim();
  if (!text) return 0;
  if (/^\d+$/.test(text)) return Number(text);
  const parsed = Date.parse(text.includes('T') ? text : `${text}T00:00:00`);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

export async function upsertFootprintPlace(tx: QueryRunner, input: Record<string, unknown>) {
  const countryName = String(input.country_name || '').trim();
  const countryCode = String(input.country_code || '').trim().toUpperCase();
  const cityName = String(input.city_name || '').trim();
  if (!countryName && !countryCode && !cityName) return 0;
  const existing = await runnerOne<{ id: number }>(tx,
    `select id from ${table('footprint_places')} where lower(coalesce(country_code,'')) = lower($1)
     and lower(coalesce(country_name,'')) = lower($2) and lower(coalesce(city_name,'')) = lower($3) limit 1`,
    [countryCode, countryName, cityName],
  );
  const now = nowUnix();
  const latitude = numberOrNull(input.latitude);
  const longitude = numberOrNull(input.longitude);
  const coverUrl = String(input.cover_url || '').trim();
  if (existing?.id) {
    await tx.unsafe(
      `update ${table('footprint_places')} set country_name=$1, country_code=$2, city_name=$3,
       latitude=coalesce($4, latitude), longitude=coalesce($5, longitude),
       cover_url=case when $6 != '' then $6 else cover_url end, updated_at=$7 where id=$8`,
      [countryName, countryCode, cityName, latitude, longitude, coverUrl, now, existing.id],
    );
    return existing.id;
  }
  const inserted = await runnerOne<{ id: number }>(tx,
    `insert into ${table('footprint_places')}
     (country_name, country_code, city_name, latitude, longitude, cover_url, visit_count, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6,0,$7,$7) returning id`,
    [countryName, countryCode, cityName, latitude, longitude, coverUrl, now],
  );
  return inserted?.id || 0;
}

export async function upsertFootprintRoute(tx: QueryRunner, value: unknown, slug = simpleSlug) {
  const name = String(value || '').trim();
  if (!name) return 0;
  const existing = await runnerOne<{ id: number }>(tx, `select id from ${table('footprint_routes')} where lower(name)=lower($1) limit 1`, [name]);
  if (existing?.id) return existing.id;
  const inserted = await runnerOne<{ id: number }>(tx,
    `insert into ${table('footprint_routes')} (name, slug, description, sort_order, created_at, updated_at)
     values ($1,$2,'',0,$3,$3) returning id`, [name, slug(name), nowUnix()],
  );
  return inserted?.id || 0;
}

export async function updateVisitCounts(tx: QueryRunner, ids: number[]) {
  if (!ids.length) return;
  await tx.unsafe(
    `update ${table('footprint_places')} p set visit_count =
     (select count(distinct post_id) from ${table('post_footprints')} where place_id = p.id), updated_at = $2
     where p.id = any($1::int[])`, [ids, nowUnix()],
  );
}

export async function savePostFootprints(tx: QueryRunner, postId: number, values: Record<string, unknown>[]) {
  const oldPlaces = await tx.unsafe<{ place_id: number }[]>(
    `delete from ${table('post_footprints')} where post_id = $1 returning place_id`, [postId],
  );
  const touched = new Set(oldPlaces.map(row => row.place_id).filter(Boolean));
  const rows = [];
  const routes = new Map<string, number>();
  for (const input of values) {
    const placeId = Number(input.place_id || 0) || await upsertFootprintPlace(tx, input);
    let routeId = Number(input.route_id || 0);
    const routeName = String(input.route_name || '').trim();
    if (!routeId && routeName) {
      routeId = routes.get(routeName) ?? await upsertFootprintRoute(tx, routeName);
      routes.set(routeName, routeId);
    }
    if (placeId) touched.add(placeId);
    rows.push({ place_id: placeId || null, route_id: routeId || 0, visited_at: parseVisitedAt(input.visited_at),
      route_order: Number(input.route_order || 0), keywords: String(input.keywords || '').trim(), note: String(input.note || '').trim() });
  }
  if (rows.length) {
    await tx.unsafe(
      `insert into ${table('post_footprints')}
         (post_id, place_id, route_id, visited_at, route_order, keywords, note, created_at, updated_at)
       select $1, f.*, $3, $3 from jsonb_to_recordset($2::text::jsonb) as f(
         place_id int, route_id int, visited_at bigint, route_order int, keywords text, note text)`,
      [postId, JSON.stringify(rows), nowUnix()],
    );
  }
  await updateVisitCounts(tx, [...touched]);
}
