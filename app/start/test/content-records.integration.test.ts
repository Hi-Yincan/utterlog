import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { initDb, sql } from '../src/backend/db/client';
import {
  addAlbumPhotos, createContentRecord, deleteContentRecord, getContentRecord, importPlaylist, listContentRecords,
  removeAlbumPhoto, updateContentRecord,
} from '../src/backend/services/content-records';

const integration = process.env.UTTERLOG_INTEGRATION_DB === '1' ? describe : describe.skip;

integration('content records and collections', () => {
  let author = 0;
  const key = crypto.randomUUID().slice(0, 12);
  beforeAll(async () => {
    const [db] = await sql`select current_database() as name`;
    if (!/test/i.test(db?.name || '')) throw new Error('Requires a disposable test database');
    expect(await initDb()).toBe(true);
    const [user] = await sql`insert into ul_users (username,email,password) values
      (${key}, ${key + '@example.test'}, 'disabled') returning id`;
    author = Number(user.id);
  }, 30_000);
  afterAll(async () => {
    if (!author) return;
    await sql`delete from ul_media where filename = ${key}`;
    await sql`delete from ul_albums where author_id = ${author}`;
    await sql`delete from ul_playlists where author_id = ${author}`;
    await sql`delete from ul_music where author_id = ${author}`;
    await sql`delete from ul_links where name = ${key}`;
    await sql`delete from ul_rss_subscriptions where site_name = ${key}`;
    await sql`delete from ul_users where id = ${author}`;
    await sql.end({ timeout: 3 });
  });

  test('moves a batch across albums, refreshes both counts, and detaches images when an album is removed', async () => {
    const a = await createContentRecord('albums', { title: key + '-a' }, author);
    const b = await createContentRecord('albums', { title: key + '-b', status: 'public' }, author);
    expect(await getContentRecord('albums', String(a.id))).toBeNull();
    const media = await sql`insert into ul_media (name, filename, url, mime_type, category)
      values ('a',${key},'/a.jpg','image/jpeg','image'), ('b',${key},'/b.jpg','image/jpeg','image'),
             ('c',${key},'/c.txt','text/plain','other') returning id`;
    const ids = media.map(row => row.id);
    expect(await addAlbumPhotos(a.id, [])).toEqual({ added: 0, photo_count: 0 });
    expect(await addAlbumPhotos(a.id, [...ids, ids[0]])).toEqual({ added: 4, photo_count: 2 });
    expect(await addAlbumPhotos(b.id, [ids[0]])).toEqual({ added: 1, photo_count: 1 });
    expect(await getContentRecord('albums', String(a.id), true)).toMatchObject({ photo_count: 1 });
    expect(await removeAlbumPhoto(a.id, ids[1])).toEqual({ removed: true, photo_count: 0 });
    await deleteContentRecord('albums', b.id);
    expect(await sql`select id from ul_media where filename=${key} and album_id <> 0`).toHaveLength(0);
    await expect(deleteContentRecord('albums', b.id)).rejects.toMatchObject({ status: 404 });
    await expect(updateContentRecord('albums', b.id, { title: key })).rejects.toMatchObject({ status: 404 });
  });

  test('a feed address change preserves link data, removes unused subscriptions and never returns contact email to readers', async () => {
    const url = 'https://' + key + '.example.test';
    const { id } = await createContentRecord('links', { name: key, url, email: 'hello@example.test', rss_url: url + '/a' }, author);
    const result = await updateContentRecord('links', id, { rss_url: url + '/b' });
    expect(result).toMatchObject({ rss_subscription_synced: true, rss_subscription_deleted: 1 });
    expect(await getContentRecord('links', String(id))).not.toHaveProperty('email');
    expect(await getContentRecord('links', String(id), true)).toMatchObject({ name: key, email: 'hello@example.test' });
    expect(await deleteContentRecord('links', id)).toMatchObject({ rss_subscription_deleted: 1 });
  });

  test('playlist import accepts both URL fields and filters non-public songs on the public read', async () => {
    const playlist = await importPlaylist({ title: key, songs: [
      { title: 'a', url: '/a' }, { title: 'b', play_url: '/b' },
    ] }, author);
    expect(playlist.imported).toBe(2);
    const music = await sql`select id, play_url from ul_music where author_id = ${author} order by title`;
    expect(music.map(m => m.play_url)).toEqual(['/a', '/b']);
    await updateContentRecord('music', music[1].id, { status: 'draft' });
    const read = await getContentRecord('playlists', String(playlist.id));
    expect(read).toMatchObject({ songs: [{ title: 'a' }] });
    const { rows } = await listContentRecords('music', { status: 'draft' });
    expect(rows.some(row => row.id === music[1].id)).toBe(false);
    expect(await getContentRecord('music', String(music[1].id))).toBeNull();
  });
});
