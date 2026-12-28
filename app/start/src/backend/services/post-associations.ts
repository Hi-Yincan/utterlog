import { savePostFootprints } from './footprint-store';
import { runnerOne, type QueryRunner } from '../db/runner';
import { table } from '../config';
import { nowUnix } from '../db/helpers';
import { simpleSlug } from './record-values';

type Input = Record<string, unknown>;

async function defaultCategoryId(tx: QueryRunner) {
  // Keep the default lookup on the transaction connection, even with a cold options cache.
  const found = await tx.unsafe<{ id: number }[]>(
    `select id from ${table('metas')} where type = 'category'
     order by (slug = (select trim(value) from ${table('options')} where name = 'default_category')) desc nulls last, id
     limit 1`,
  );
  if (found[0]) return found[0].id;
  return (await runnerOne<{ id: number }>(tx,
    `insert into ${table('metas')} (name, slug, type, count, created_at, updated_at)
     values ($1,$2,'category',0,$3,$3)
     on conflict (slug, type) do update set name = excluded.name, updated_at = excluded.updated_at
     returning id`,
    ['日常', simpleSlug('日常'), nowUnix()],
  ))!.id;
}

async function saveTags(tx: QueryRunner, values: unknown[]) {
  // v1 uses the last spelling for names sharing a slug. Deduplicate before ON CONFLICT.
  const names = new Map<string, string>();
  for (const raw of values) {
    const name = String(raw || '').trim();
    if (name) names.set(simpleSlug(name), name);
  }
  if (!names.size) return [];
  const tags = await tx.unsafe<{ id: number }[]>(
    `insert into ${table('metas')} (name, slug, type, count, created_at, updated_at)
     select name, slug, 'tag', 0, $3, $3 from unnest($1::text[], $2::text[]) as tags(slug, name)
     on conflict (slug, type) do update set name = excluded.name, updated_at = excluded.updated_at
     returning id`,
    [[...names.keys()], [...names.values()], nowUnix()],
  );
  return tags.map(tag => tag.id);
}

export async function updateMetaCounts(tx: QueryRunner, ids: number[]) {
  if (!ids.length) return;
  await tx.unsafe(
    `update ${table('metas')} m set count = (select count(*) from ${table('relationships')} r where r.meta_id = m.id)
     where m.id = any($1::int[]) and m.type in ('category', 'tag')`, [ids],
  );
}

async function savePostRelationships(tx: QueryRunner, postId: number, body: Input) {
  if (!Object.hasOwn(body, 'category_ids') && !Object.hasOwn(body, 'tag_names')) return;
  const previous = await tx.unsafe<{ id: number; type: string }[]>(
    `delete from ${table('relationships')} r using ${table('metas')} m
     where r.post_id = $1 and r.meta_id = m.id and m.type in ('category','tag')
     returning m.id, m.type`, [postId],
  );
  const existing = (type: string) => previous.filter(row => row.type === type).map(row => row.id);
  const categories = Array.isArray(body.category_ids)
    ? body.category_ids.map(Number).filter(id => Number.isInteger(id) && id > 0)
    : existing('category');
  if (!categories.length) categories.push(await defaultCategoryId(tx));
  const tags = Array.isArray(body.tag_names) ? await saveTags(tx, body.tag_names) : existing('tag');
  const ids = new Set([...categories, ...tags]);
  await tx.unsafe(
    `insert into ${table('relationships')} (post_id, meta_id, created_at)
     select $1, meta_id, $3 from unnest($2::int[]) as ids(meta_id) on conflict do nothing`,
    [postId, [...ids], nowUnix()],
  );
  for (const row of previous) ids.add(row.id);
  await updateMetaCounts(tx, [...ids]);
}

function records(values: unknown[]) {
  return values.filter((item): item is Input => item !== null && typeof item === 'object');
}

async function savePostEpisodes(tx: QueryRunner, postId: number, values: unknown[]) {
  await tx.unsafe(`delete from ${table('post_episodes')} where post_id = $1`, [postId]);
  const rows = records(values).map((v, i) => ({
    episode_no: Number(v.episode_no || i + 1), title: String(v.title || ''), video_url: String(v.video_url || ''),
    embed_url: String(v.embed_url || ''), platform: String(v.platform || ''),
    alt_sources: Array.isArray(v.alt_sources) ? v.alt_sources : [], duration: String(v.duration || 0),
    cover_url: String(v.cover_url || ''), sort_order: Number(v.sort_order ?? i + 1),
  }));
  if (!rows.length) return;
  await tx.unsafe(
    `insert into ${table('post_episodes')}
       (post_id, episode_no, title, video_url, embed_url, platform, alt_sources, duration, cover_url, sort_order, created_at, updated_at)
     select $1, e.*, $3, $3 from jsonb_to_recordset($2::text::jsonb) as e(
       episode_no int, title text, video_url text, embed_url text, platform text, alt_sources jsonb,
       duration text, cover_url text, sort_order int)`, [postId, JSON.stringify(rows), nowUnix()],
  );
}

/** Omitted collections stay untouched. A failure must also roll back the parent post. */
export async function savePostAssociations(tx: QueryRunner, postId: number, body: Input) {
  await savePostRelationships(tx, postId, body);
  if (Array.isArray(body.episodes)) await savePostEpisodes(tx, postId, body.episodes);
  if (Array.isArray(body.footprints)) await savePostFootprints(tx, postId, records(body.footprints));
}
