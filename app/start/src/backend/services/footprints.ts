import { table } from '../config';
import { sql } from '../db/client';
import { many, nowUnix } from '../db/helpers';
import {
  readFootprints, upsertFootprintPlace, upsertFootprintRoute, updateVisitCounts, type FootprintFilters,
} from './footprint-store';
import { optionValue } from '../db/options';

export class FootprintServiceError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

function firstNonEmpty(...values: unknown[]) {
  for (const value of values) {
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
}

function mapValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

async function fetchJson<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json() as T;
  } finally {
    clearTimeout(timer);
  }
}

function parseFootprintDate(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value);
  const text = String(value || '').trim();
  if (!text) return 0;
  if (/^\d+$/.test(text)) return Number(text);
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (dateOnly) {
    return Math.floor(new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 0, 0, 0).getTime() / 1000);
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

export async function updatePostFootprint(id: number, input: Record<string, unknown>) {
  if (!Number.isInteger(id) || id <= 0) throw new FootprintServiceError(400, 'VALIDATION_ERROR', '参数错误');
  await sql.begin(async tx => {
    const [old] = await tx.unsafe<{ place_id: number }[]>(
      `select place_id from ${table('post_footprints')} where id = $1 for update`, [id],
    );
    if (!old) throw new FootprintServiceError(404, 'NOT_FOUND', '足迹不存在');
    const placeId = Number(input.place_id || 0) || await upsertFootprintPlace(tx, input);
    // Retain the original admin slug format. Article edits also fold punctuation.
    const routeId = Number(input.route_id || 0) || await upsertFootprintRoute(tx, input.route_name,
      name => String(name).toLowerCase().replace(/\s+/g, '-'));
    await tx.unsafe(
      `update ${table('post_footprints')}
       set place_id=$1, route_id=$2, visited_at=$3, route_order=$4, keywords=$5, note=$6, updated_at=$7
       where id=$8`,
      [placeId || null, routeId || 0, parseFootprintDate(input.visited_at), Number(input.route_order || 0),
        String(input.keywords || '').trim(), String(input.note || '').trim(), nowUnix(), id],
    );
    await updateVisitCounts(tx, [old.place_id, placeId].filter(Boolean));
  });
}

export function listAdminFootprints(filters: FootprintFilters = {}) {
  return readFootprints(filters, 'admin');
}

export async function listFootprintPlaces(searchValue = '') {
  const search = searchValue.trim();
  const params: unknown[] = [100];
  let where = '';
  if (search) {
    params.push(`%${search}%`);
    where = `where country_name ilike $2 or country_code ilike $2 or city_name ilike $2`;
  }
  return many<Record<string, unknown>>(
    `select id, country_name, country_code, city_name, latitude, longitude, coalesce(cover_url,'') as cover_url,
            coalesce(visit_count,0) as visit_count, created_at, updated_at
     from ${table('footprint_places')} ${where}
     order by visit_count desc, updated_at desc, id desc limit $1`,
    params,
  ).catch(() => []);
}

function pickGeocodeCity(results: any[]) {
  for (const preferred of ['locality', 'administrative_area_level_1']) {
    for (const result of results || []) {
      if (Array.isArray(result.types) && result.types.includes(preferred)) return String(result.long_name || '');
    }
  }
  return '';
}

export async function geocodeFootprint(input: Record<string, unknown>) {
  let query = String(input.query || '').trim();
  if (!query) query = `${String(input.country || '').trim()} ${String(input.city || '').trim()}`.trim();
  if (!query) throw new FootprintServiceError(400, 'VALIDATION_ERROR', '请输入国家或城市');
  try {
    const payload = await fetchJson<any>(`https://v.wpista.com/marker/geocode?address=${encodeURIComponent(query)}`);
    if (payload.status !== 'success' || payload.code !== 200) {
      throw new FootprintServiceError(502, 'GEOCODE_FAILED', '地理编码服务没有返回有效结果');
    }
    const message = payload.message || {};
    let city = String(input.city || '').trim() || pickGeocodeCity(message.results || []);
    if (!city && !message.country_code) city = String(message.province || '');
    return { query, address: message.adresss || message.address || '', country_name: message.country || '',
      country_code: String(message.country_code || '').toUpperCase(), city_name: city,
      latitude: message.lat, longitude: message.lng, provider: 'wpista' };
  } catch (error) {
    if (error instanceof FootprintServiceError) throw error;
    throw new FootprintServiceError(502, 'GEOCODE_FAILED', error instanceof Error ? error.message : '地理编码失败');
  }
}

async function reverseGeocodeMapbox(lat: number, lng: number) {
  const token = (await optionValue('mapbox_access_token', '')).trim() || (await optionValue('footprint_mapbox_token', '')).trim();
  if (!token) throw new Error('mapbox token missing');
  const apiUrl = ((await optionValue('mapbox_api_url', 'https://api.mapbox.com')).trim() || 'https://api.mapbox.com').replace(/\/+$/, '');
  const query = new URLSearchParams({ access_token: token, language: 'zh', types: 'place,locality,district,region,country' });
  const payload = await fetchJson<any>(`${apiUrl}/geocoding/v5/mapbox.places/${encodeURIComponent(`${lng.toFixed(6)},${lat.toFixed(6)}`)}.json?${query}`);
  for (const preferred of ['place', 'locality', 'district', 'region', 'country']) {
    for (const feature of payload.features || []) {
      if (!Array.isArray(feature.place_type) || !feature.place_type.includes(preferred)) continue;
      const name = firstNonEmpty(feature.text, feature.place_name);
      if (!name) continue;
      const result: Record<string, string> = { location: name, provider: 'mapbox' };
      if (['place', 'locality', 'district'].includes(preferred)) result.city = name;
      if (preferred === 'region') result.region = name;
      if (preferred === 'country') result.country = name;
      for (const context of feature.context || []) {
        if (!result.region && String(context.id || '').startsWith('region.')) result.region = String(context.text || '').trim();
        if (!result.country && String(context.id || '').startsWith('country.')) result.country = String(context.text || '').trim();
      }
      return result;
    }
  }
  throw new Error('mapbox no result');
}

async function reverseGeocodeAmap(lat: number, lng: number) {
  const key = (await optionValue('amap_api_key', '')).trim();
  if (!key) throw new Error('amap key missing');
  const query = new URLSearchParams({ key, location: `${lng.toFixed(6)},${lat.toFixed(6)}`, extensions: 'base', output: 'json' });
  const payload = await fetchJson<Record<string, unknown>>(`https://restapi.amap.com/v3/geocode/regeo?${query}`, 5000);
  if (String(payload.status || '') !== '1') throw new Error(`amap status ${payload.status}`);
  const component = mapValue(mapValue(payload.regeocode).addressComponent);
  const city = firstNonEmpty(component.city, component.district, component.province);
  const region = firstNonEmpty(component.province);
  const country = firstNonEmpty(component.country);
  const location = firstNonEmpty(city, region, country);
  if (!location) throw new Error('amap no result');
  return { location, city, region, country, provider: 'amap' };
}

async function reverseGeocodeTencent(lat: number, lng: number) {
  const key = (await optionValue('tencent_maps_api_key', '')).trim();
  if (!key) throw new Error('tencent key missing');
  const query = new URLSearchParams({ key, location: `${lat.toFixed(6)},${lng.toFixed(6)}`, get_poi: '0' });
  const payload = await fetchJson<any>(`https://apis.map.qq.com/ws/geocoder/v1/?${query}`, 5000);
  if (payload.status !== 0) throw new Error(`tencent status ${payload.status}`);
  const component = payload.result?.address_component || {};
  const city = firstNonEmpty(component.city, component.district, component.province);
  const location = firstNonEmpty(city, component.province, component.nation);
  if (!location) throw new Error('tencent no result');
  return { location, city, region: component.province || '', country: component.nation || '', provider: 'tencent' };
}

export async function reverseLocation(lat: number, lng: number) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new FootprintServiceError(400, 'VALIDATION_ERROR', '无效的坐标');
  }
  // 三家依次试，谁先给出城市名就用谁。没配 key 的会立刻抛错跳过。
  //
  // **失败原因必须记下来。** 原来这里的 catch 是空的，三家全挂就返回 {}，
  // 前台只会说「未能识别城市」—— 服务端一行日志都没有，根本无从判断是
  // key 没配、token 失效、还是对方接口下线。线上真出过：Mapbox token 本身
  // 有效（tokens/v2 返回 TokenValid），但 geocoding 的 v5 / v6 都回 403，
  // 排查只能靠手动 curl 才发现。
  const failures: string[] = [];
  for (const lookup of [reverseGeocodeMapbox, reverseGeocodeAmap, reverseGeocodeTencent]) {
    try {
      const result = await lookup(lat, lng);
      if (String(result.location || '').trim()) return result;
      failures.push(`${lookup.name}: 无匹配结果`);
    } catch (error) {
      failures.push(`${lookup.name}: ${(error as Error)?.message || error}`);
    }
  }
  console.warn(`[geocode] 逆地理编码全部失败 (${lat.toFixed(4)},${lng.toFixed(4)}): ${failures.join(' | ')}`);
  return {};
}
