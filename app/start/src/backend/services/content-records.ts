import { sql } from '../db/client';
import { runnerOne } from '../db/runner';
import { tableColumns } from '../db/columns';
import { normalizeJsonbValue, simpleSlug } from './record-values';
import { pageMeta } from '../pagination';
import { rowsChanged } from '../db/result';
import { table } from '../config';
import { exec, many, nowUnix, one } from '../db/helpers';
import { stripSiteOrigin, stripSiteOriginList } from '../public-post-fields';
import { friendLinkAvatar, invalidateFriendLinks } from './friend-links';
import { contentStatus, publicLinkRow, readContentPage, type ContentListOptions } from './content-query';
import { contentResources, type ContentResource } from '../../../../shared/api/domains';

export { contentResources, type ContentResource };
const resourceSet = new Set<string>(contentResources);
const protectedColumns = new Set(['id']);
const updateProtectedColumns = new Set(['id', 'created_at', 'author_id', 'blog_author_id']);

export class ContentRecordError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function asContentResource(value: string): ContentResource {
  if (!resourceSet.has(value)) throw new ContentRecordError(404, 'NOT_FOUND', '内容类型不存在');
  return value as ContentResource;
}

export function listContentRecords(resource: ContentResource, options: ContentListOptions = {}) {
  return readContentPage(resource, options, 'api');
}

export async function getContentRecord(resource: ContentResource, id: string, authed = false) {
  const numericId = Number(id);
  const row = resource === 'albums'
    ? await one<Record<string, unknown>>(`select * from ${table(resource)} where id::text = $1 or slug = $1`, [id])
    : Number.isInteger(numericId) && numericId > 0
      ? await one<Record<string, unknown>>(`select * from ${table(resource)} where id = $1`, [numericId])
      : null;
  if (!row) return null;
  if (!authed && row.status !== contentStatus(resource, false)) return null;
  if (resource === 'links') return publicLinkRow(row, authed);
  if (resource !== 'playlists') return stripSiteOrigin(row, authed);
  const songs = await many<Record<string, unknown>>(
    `select m.* from ${table('playlist_songs')} ps join ${table('music')} m on m.id = ps.music_id
     where ps.playlist_id = $1${authed ? '' : " and m.status = 'publish'"} order by ps.sort_order asc, ps.id asc`, [row.id],
  ).catch(() => []);
  return { ...stripSiteOrigin(row, authed), songs: stripSiteOriginList(songs, authed) };
}

async function insertRecord(resource: ContentResource, body: Record<string, unknown>, userId: number, knownColumns?: ReadonlySet<string>) {
  const columns = knownColumns ?? await tableColumns(resource);
  const now = nowUnix();
  const data: Record<string, unknown> = { ...body, created_at: body.created_at ?? now, updated_at: body.updated_at ?? now };
  // ul_books 的作者列叫 blog_author_id（NOT NULL 且没有默认值），其它内容表叫 author_id。
  // 以前只兜 author_id，插图书就会撞 "null value in column blog_author_id" —— 图书一条也加不进去。
  for (const authorColumn of ['author_id', 'blog_author_id']) {
    if (columns.has(authorColumn) && !data[authorColumn]) data[authorColumn] = userId || 1;
  }
  if (columns.has('slug') && !data.slug) data.slug = simpleSlug(data.title || data.name);
  const entries = Object.entries(data).filter(([key]) => columns.has(key) && !protectedColumns.has(key));
  if (entries.length === 0) throw new ContentRecordError(400, 'VALIDATION_ERROR', '没有可写入的字段');
  const names = entries.map(([key]) => key);
  const values = entries.map(([key, value]) => key === 'meta' ? normalizeJsonbValue(value) : value ?? null);
  const inserted = await one<{ id: number }>(
    `insert into ${table(resource)} (${names.join(', ')}) values (${names.map((_, index) => `$${index + 1}`).join(', ')}) returning id`,
    values,
  );
  return Number(inserted?.id || 0);
}

async function updateRecord(resource: ContentResource, id: number, body: Record<string, unknown>) {
  const columns = await tableColumns(resource);
  const entries = Object.entries({ ...body, updated_at: nowUnix() })
    .filter(([key]) => columns.has(key) && !updateProtectedColumns.has(key));
  if (!entries.length) throw new ContentRecordError(400, 'VALIDATION_ERROR', '没有可写入的字段');
  const values = entries.map(([key, value]) => key === 'meta' ? normalizeJsonbValue(value) : value ?? null);
  // PostgreSQL 19 RETURNING gives both sides of a feed change in the same statement.
  const projection = resource === 'links'
    ? `new.id, old.rss_url as old_feed, new.rss_url, new.name, new.url, new.logo, new.email${columns.has('icon_url') ? ', new.icon_url' : ''}`
    : 'id';
  const row = await one<Record<string, unknown>>(
    `update ${table(resource)} set ${entries.map(([key], index) => `${key} = $${index + 1}`).join(', ')}
     where id = $${entries.length + 1} returning ${projection}`, [...values, id],
  );
  if (!row) throw new ContentRecordError(404, 'NOT_FOUND', '内容不存在');
  return row;
}

async function mirrorLinkRssSubscription(link: Record<string, unknown>) {
  const feedUrl = String(link.rss_url || '').trim();
  const siteUrl = String(link.url || '').trim();
  if (!feedUrl || !siteUrl) return { rss_subscription_synced: false };
  await exec(
    `insert into ${table('rss_subscriptions')} (user_id, site_url, feed_url, site_name, site_avatar, last_fetched_at, created_at)
     values (1,$1,$2,$3,$4,0,$5)
     on conflict (user_id, feed_url) do update set site_url = excluded.site_url, site_name = excluded.site_name, site_avatar = excluded.site_avatar`,
    [
      siteUrl, feedUrl, String(link.name || siteUrl),
      // 订阅页的头像就是这一列 —— 带上 Gravatar 兜底，回填过邮箱的友链在订阅页
      // 也能显示头像，不用再退回 favicon 服务
      friendLinkAvatar({ email: String(link.email || ''), logo: String(link.logo || ''), iconUrl: String(link.icon_url || '') }, 256),
      nowUnix(),
    ],
  );
  return { rss_subscription_synced: true };
}

async function deleteUnusedLinkRssSubscription(feedUrl: unknown) {
  const rssUrl = String(feedUrl || '').trim();
  if (!rssUrl) return { rss_subscription_deleted: 0, feed_items_deleted: 0 };
  const rows = await many<{ id: number }>(
    `select rs.id from ${table('rss_subscriptions')} rs where rs.user_id = 1 and rs.feed_url = $1
     and not exists (select 1 from ${table('links')} l where coalesce(l.rss_url, '') = $1)`,
    [rssUrl],
  ).catch(() => []);
  const ids = rows.map((row) => Number(row.id)).filter(Boolean);
  if (!ids.length) return { rss_subscription_deleted: 0, feed_items_deleted: 0 };
  const feedItems = rowsChanged(await exec(`delete from ${table('feed_items')} where subscription_id = any($1::int[])`, [ids]).catch(() => null));
  const subscriptions = rowsChanged(await exec(`delete from ${table('rss_subscriptions')} where id = any($1::int[])`, [ids]).catch(() => null));
  return { rss_subscription_deleted: subscriptions, feed_items_deleted: feedItems };
}

export async function createContentRecord(resource: ContentResource, body: Record<string, unknown>, userId: number) {
  const id = await insertRecord(resource, body, userId);
  if (resource === 'links') invalidateFriendLinks();
  const rss = resource === 'links' ? await mirrorLinkRssSubscription({ ...body, id }) : {};
  return { id, ...rss };
}

export async function updateContentRecord(resource: ContentResource, id: number, body: Record<string, unknown>) {
  if (!Number.isInteger(id) || id <= 0) throw new ContentRecordError(400, 'BAD_REQUEST', '内容 ID 无效');
  const after = await updateRecord(resource, id, body);
  if (resource !== 'links') return { id };
  invalidateFriendLinks();
  const synced = await mirrorLinkRssSubscription(after);
  const oldFeed = String(after.old_feed || '').trim();
  const newFeed = String(after.rss_url || '').trim();
  const removed = oldFeed && oldFeed !== newFeed ? await deleteUnusedLinkRssSubscription(oldFeed) : { rss_subscription_deleted: 0, feed_items_deleted: 0 };
  return { id, ...synced, ...removed };
}

export async function deleteContentRecord(resource: ContentResource, id: number) {
  if (!Number.isInteger(id) || id <= 0) throw new ContentRecordError(400, 'BAD_REQUEST', '内容 ID 无效');
  const before = await one<Record<string, unknown>>(
    resource === 'albums'
      ? `with removed as (delete from ${table('albums')} where id = $1 returning id),
              unassigned as (update ${table('media')} set album_id = 0 where album_id in (select id from removed))
          select id from removed`
      : `delete from ${table(resource)} where id = $1 returning ${resource === 'links' ? 'rss_url' : 'id'}`,
    [id],
  );
  if (!before) throw new ContentRecordError(404, 'NOT_FOUND', '内容不存在');
  if (resource !== 'links') return null;
  invalidateFriendLinks();
  return deleteUnusedLinkRssSubscription(before.rss_url);
}

function positiveId(value: unknown, label: string) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new ContentRecordError(400, 'BAD_REQUEST', `${label} 无效`);
  return id;
}

async function ensureRecord(resource: ContentResource, id: number) {
  const row = await one<{ id: number }>(`select id from ${table(resource)} where id = $1`, [id]);
  if (!row) throw new ContentRecordError(404, 'NOT_FOUND', '内容不存在');
}

export async function addPlaylistSong(playlistValue: unknown, musicValue: unknown) {
  const playlistId = positiveId(playlistValue, '播放列表 ID');
  const musicId = positiveId(musicValue, '音乐 ID');
  await ensureRecord('playlists', playlistId);
  await ensureRecord('music', musicId);
  const maxOrder = await one<{ max: number }>(
    `select coalesce(max(sort_order), 0)::int as max from ${table('playlist_songs')} where playlist_id = $1`, [playlistId],
  );
  await exec(
    `insert into ${table('playlist_songs')} (playlist_id, music_id, sort_order, created_at)
     values ($1,$2,$3,$4) on conflict (playlist_id, music_id) do nothing`,
    [playlistId, musicId, Number(maxOrder?.max || 0) + 1, nowUnix()],
  );
  await exec(
    `update ${table('playlists')} set song_count = (select count(*) from ${table('playlist_songs')} where playlist_id = $1),
     updated_at = $2 where id = $1`, [playlistId, nowUnix()],
  );
}

export async function removePlaylistSong(playlistValue: unknown, musicValue: unknown) {
  const playlistId = positiveId(playlistValue, '播放列表 ID');
  const musicId = positiveId(musicValue, '音乐 ID');
  await ensureRecord('playlists', playlistId);
  await exec(`delete from ${table('playlist_songs')} where playlist_id = $1 and music_id = $2`, [playlistId, musicId]);
  await exec(
    `update ${table('playlists')} set song_count = (select count(*) from ${table('playlist_songs')} where playlist_id = $1),
     updated_at = $2 where id = $1`, [playlistId, nowUnix()],
  );
}

export async function importPlaylist(body: Record<string, any>, userId: number) {
  const playlistId = await insertRecord('playlists', {
    title: body.title || `${body.server || 'remote'} playlist ${body.playlist_id || ''}`.trim(),
    description: body.playlist_id ? `Imported playlist id: ${body.playlist_id}` : '',
    status: 'publish',
  }, userId);
  let imported = 0;
  if (Array.isArray(body.songs)) {
    // Column discovery is per import, never per song. Don't cache schema metadata across migrations.
    const columns = body.songs.length ? await tableColumns('music').catch(() => new Set<string>()) : undefined;
    for (const song of body.songs) {
      if (!song || typeof song !== 'object') continue;
      const musicId = await insertRecord('music', {
        title: song.title || song.name || '',
        artist: song.artist || '',
        album: song.album || '',
        cover_url: song.cover_url || song.cover || '',
        [columns?.has('play_url') ? 'play_url' : 'url']: song.play_url || song.url || '',
        status: 'publish',
      }, userId, columns).catch(() => 0);
      if (!musicId) continue;
      imported += 1;
      await exec(
        `insert into ${table('playlist_songs')} (playlist_id, music_id, sort_order, created_at)
         values ($1,$2,$3,$4) on conflict (playlist_id, music_id) do nothing`,
        [playlistId, musicId, imported, nowUnix()],
      ).catch(() => {});
    }
    await exec(`update ${table('playlists')} set song_count = $1, updated_at = $2 where id = $3`, [imported, nowUnix(), playlistId]);
  }
  return { id: playlistId, imported };
}

export async function listAlbumPhotos(albumValue: unknown, options: { page?: number; perPage?: number } = {}) {
  const albumId = positiveId(albumValue, '相册 ID');
  await ensureRecord('albums', albumId);
  const page = Math.max(1, Math.floor(options.page || 1));
  const perPage = Math.min(500, Math.max(1, Math.floor(options.perPage || 20)));
  const totalRow = await one<{ count: string }>(
    `select count(*)::text as count from ${table('media')} where album_id = $1 and category = 'image'`, [albumId],
  );
  const rows = await many<Record<string, unknown>>(
    `select * from ${table('media')} where album_id = $1 and category = 'image'
     order by created_at desc limit $2 offset $3`, [albumId, perPage, (page - 1) * perPage],
  );
  const total = Number(totalRow?.count || 0);
  return { rows, meta: pageMeta(total, page, perPage) };
}

async function moveAlbumPhotos(albumId: number, mediaIds: number[], detach: boolean) {
  return sql.begin(async tx => {
    const target = await runnerOne(tx, `select id from ${table('albums')} where id = $1 for update`, [albumId]);
    if (!target) throw new ContentRecordError(404, 'NOT_FOUND', '内容不存在');
    const moved = await tx.unsafe<{ old_id: number }[]>(
      `update ${table('media')} set album_id = ${detach ? '0' : '$1'}
       where id = any($2::int[]) and ${detach ? 'album_id = $1' : "category = 'image'"} returning old.album_id as old_id`,
      [albumId, mediaIds],
    );
    // Moving photos also affects the source albums. Read each new count after the update has executed.
    const touched = [...new Set([albumId, ...moved.map(r => r.old_id).filter(id => id > 0)])];
    const albums = await tx.unsafe<{ id: number; photo_count: number }[]>(
      `update ${table('albums')} a set photo_count =
         (select count(*) from ${table('media')} m where m.album_id = a.id and m.category = 'image'),
         updated_at = $2 where a.id = any($1::int[]) returning a.id, a.photo_count`, [touched, nowUnix()],
    );
    return albums.find(a => a.id === albumId)!.photo_count;
  });
}

export async function addAlbumPhotos(albumValue: unknown, mediaValues: unknown) {
  const albumId = positiveId(albumValue, '相册 ID');
  const mediaIds = Array.isArray(mediaValues)
    ? mediaValues.map(Number).filter(id => Number.isInteger(id) && id > 0)
    : [];
  // Keep legacy added semantics, including duplicate IDs in the submitted count.
  return { added: mediaIds.length, photo_count: await moveAlbumPhotos(albumId, mediaIds, false) };
}

export async function removeAlbumPhoto(albumValue: unknown, mediaValue: unknown) {
  const albumId = positiveId(albumValue, '相册 ID');
  const mediaId = positiveId(mediaValue, '媒体 ID');
  return { removed: true, photo_count: await moveAlbumPhotos(albumId, [mediaId], true) };
}
