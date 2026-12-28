import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { initDb, sql } from '../src/backend/db/client';
import { createPost, deletePost, updatePost } from '../src/backend/services/posts';

/**
 * 发文章 / 草稿转发布的事务语义。
 *
 * 这些行为只能在真库上验（没有数据库就没有事务可言），所以按仓库既有做法
 * 用环境变量开关，并且强制要求跑在一次性测试库上：
 *
 *   UTTERLOG_TRANSACTION_INTEGRATION_DB=1 DB_NAME=utterlog_test bun test app/start/test/posts-transaction.integration.test.ts
 *
 * 断言的是行为，不是源码文本：
 *   - 并发发文章拿到不同的主键和编号（原来锁在事务外，等于没加）；
 *   - 草稿转发布时关系跟着搬走；
 *   - 搬关系失败时整件事回滚，不留下重复文章或半截数据。
 */
const integration = process.env.UTTERLOG_TRANSACTION_INTEGRATION_DB === '1' || process.env.UTTERLOG_INTEGRATION_DB === '1'
  ? describe : describe.skip;

integration('post publishing transactions', () => {
  let userId = 0;

  beforeAll(async () => {
    const [row] = await sql<{ name: string }[]>`select current_database() as name`;
    if (!/test/i.test(row?.name || '')) {
      throw new Error('Transaction integration tests require a disposable database whose name contains "test"');
    }
    await initDb();
    const username = 'worker-' + crypto.randomUUID().slice(0, 12);
    const [user] = await sql<{ id: number }[]>`
      insert into ${sql('ul_users')} (username, email, password)
      values (${username}, ${username + '@example.test'}, 'x')
      returning id`;
    userId = Number(user?.id || 0);
  }, 30_000);

  afterAll(async () => {
    if (!userId) return;
    // Only remove this suite's posts. The navigation suite requires a clean timeline.
    await sql`delete from ul_posts where author_id = ${userId}`;
    await sql`delete from ul_users where id = ${userId}`;
  });

  test('concurrent publishes get distinct ids and display ids', async () => {
    const ids = await Promise.all(Array.from({ length: 5 }, (_, index) => createPost({
      title: `并发文章 ${index}`,
      slug: `concurrent-${index}-${Date.now()}`,
      content: '并发',
      status: 'publish',
      type: 'post',
    }, userId)));
    expect(new Set(ids).size).toBe(5);
    const rows = await sql<{ id: number; display_id: number }[]>`
      select id, coalesce(display_id,0) as display_id from ${sql('ul_posts')} where id = any(${ids})`;
    expect(rows.length).toBe(5);
    expect(new Set(rows.map((row) => Number(row.display_id))).size).toBe(5);
  });

  test('publishing a draft moves its relationships to the new post', async () => {
    const [meta] = await sql<{ id: number }[]>`
      insert into ${sql('ul_metas')} (name, slug, type, count, created_at, updated_at)
      values ('事务分类', 'tx-category', 'category', 0, 0, 0)
      on conflict (slug, type) do update set name = excluded.name
      returning id`;
    const draftId = await createPost({
      title: '草稿',
      slug: `draft-${Date.now()}`,
      content: '草稿内容',
      status: 'draft',
      type: 'post',
      category_ids: [Number(meta.id)],
    }, userId);
    expect(draftId).toBeLessThan(0);

    const publishedId = await updatePost(draftId, { status: 'publish' });
    expect(publishedId).toBeGreaterThan(0);
    expect(publishedId).not.toBe(draftId);

    const [old] = await sql<{ id: number }[]>`select id from ${sql('ul_posts')} where id = ${draftId}`;
    expect(old).toBeUndefined();
    const relations = await sql<{ post_id: number }[]>`
      select post_id from ${sql('ul_relationships')} where post_id = ${publishedId}`;
    expect(relations.length).toBe(1);
  });

  test('a failure while moving relationships rolls the whole conversion back', async () => {
    const [meta] = await sql<{ id: number }[]>`
      insert into ${sql('ul_metas')} (name, slug, type, count, created_at, updated_at)
      values ('回滚分类', 'rollback-category', 'category', 0, 0, 0)
      on conflict (slug, type) do update set name = excluded.name
      returning id`;
    const draftId = await createPost({
      title: '会失败的草稿',
      slug: `rollback-draft-${Date.now()}`,
      content: '草稿内容',
      status: 'draft',
      type: 'post',
      category_ids: [Number(meta.id)],
    }, userId);
    const before = await sql<{ count: string }[]>`select count(*)::text as count from ${sql('ul_posts')}`;

    await sql`
      create function public.worker_reject_relationship_move() returns trigger language plpgsql as $$
      begin
        raise exception 'test failure while moving relationships';
      end $$`;
    await sql`
      create trigger worker_reject_relationship_move before update on ${sql('ul_relationships')}
      for each row execute function public.worker_reject_relationship_move()`;
    try {
      await expect(updatePost(draftId, { status: 'publish' })).rejects.toThrow();
    } finally {
      await sql`drop trigger if exists worker_reject_relationship_move on ${sql('ul_relationships')}`;
      await sql`drop function if exists public.worker_reject_relationship_move()`;
    }

    // 草稿还在（没被换成新文章），也没有多出半截的新文章。
    const [draft] = await sql<{ id: number; status: string }[]>`
      select id, status from ${sql('ul_posts')} where id = ${draftId}`;
    expect(draft?.status).toBe('draft');
    const after = await sql<{ count: string }[]>`select count(*)::text as count from ${sql('ul_posts')}`;
    expect(after[0]?.count).toBe(before[0]?.count);
    const relations = await sql<{ post_id: number }[]>`
      select post_id from ${sql('ul_relationships')} where post_id = ${draftId}`;
    expect(relations.length).toBe(1);
  });

  test('new child writes fail atomically, including the post and tag counters', async () => {
    const slug = `rollback-extras-${crypto.randomUUID()}`;
    const create = { title: '失败也不能留下半篇草稿', slug, tag_names: [slug], status: 'draft' };
    const invalid = { episodes: [{ title: '先写入第一集' }, { title: 'x'.repeat(201) }] };
    await expect(createPost({ ...create, ...invalid }, userId)).rejects.toThrow();
    expect(await sql`select id from ul_posts where slug = ${slug}`).toHaveLength(0);
    expect(await sql`select id from ul_metas where slug = ${slug}`).toHaveLength(0);

    const id = await createPost({ ...create, episodes: [{ title: '保留分集' }] }, userId);
    await expect(updatePost(id, { ...invalid, status: 'publish', title: '错误更新', tag_names: [] })).rejects.toThrow();
    const [post] = await sql`select id, title, status from ul_posts where slug = ${slug}`;
    expect(post).toMatchObject({ id, title: create.title, status: 'draft' });
    const [tag] = await sql`select m.count from ul_metas m join ul_relationships r on r.meta_id=m.id
      where r.post_id=${id} and m.slug=${slug}`;
    expect(tag?.count).toBe(1);
    const [episode] = await sql`select title from ul_post_episodes where post_id = ${id}`;
    expect(episode?.title).toBe('保留分集');
  });

  test('batch saves deduplicate tags, preserve omitted collections, and move every child on publish', async () => {
    const slug = `with-children-${crypto.randomUUID()}`;
    const id = await createPost({
      title: '有分集与足迹', slug, content: '正文', status: 'draft', meta: { context: ['fictional'] },
      tag_names: [slug, slug.toUpperCase(), '', '同 名', '同-名'],
      episodes: [{ title: '第一集', alt_sources: [{ url: '/a' }] }, { title: '第二集', duration: '01:02' }],
      footprints: [{ city_name: slug, route_name: slug }, { city_name: slug, route_name: slug, note: '故地重游' }],
    }, userId);
    const tags = await sql`select m.name from ul_metas m join ul_relationships r on r.meta_id=m.id
      where r.post_id=${id} and m.type='tag'`;
    expect(tags.map(t => t.name).sort()).toEqual([slug.toUpperCase(), '同-名'].sort());
    await updatePost(id, { content: '最终正文' });
    const published = await updatePost(id, { status: 'publish' });
    const [post] = await sql`select slug, content, meta from ul_posts where id = ${published}`;
    expect(post).toMatchObject({ slug, content: '最终正文', meta: { context: ['fictional'] } });
    const episodes = await sql`select title, duration, alt_sources from ul_post_episodes where post_id = ${published} order by episode_no`;
    expect(episodes).toHaveLength(2);
    expect(episodes[0]?.alt_sources).toEqual([{ url: '/a' }]);
    expect(episodes[1]?.duration).toBe('01:02');
    const places = await sql`select place_id, route_id from ul_post_footprints where post_id = ${published}`;
    expect(places).toHaveLength(2);
    expect(places[0]?.place_id).toBeGreaterThan(0);
    expect(places[0]?.route_id).toBeGreaterThan(0);
    expect(places[0]).toEqual(places[1]);
    await updatePost(published, { tag_names: [], footprints: [], episodes: [] });
    expect(await sql`select * from ul_post_episodes where post_id = ${published}`).toHaveLength(0);
    expect(await sql`select * from ul_post_footprints where post_id = ${published}`).toHaveLength(0);
    expect((await sql`select visit_count from ul_footprint_places where id = ${places[0]!.place_id}`)[0]?.visit_count).toBe(0);
    expect((await sql`select count from ul_metas where slug = ${slug}`)[0]?.count).toBe(0);
    expect(await sql`select * from ul_relationships where post_id = ${published}`).toHaveLength(1);
  });

  test('only one client can promote the same draft', async () => {
    const slug = `parallel-publish-${crypto.randomUUID()}`;
    const draft = await createPost({ title: '重复发布', slug, status: 'draft' }, userId);
    const attempts = await Promise.allSettled([updatePost(draft, { status: 'publish' }), updatePost(draft, { status: 'publish' })]);
    expect(attempts.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.find(x => x.status === 'rejected')?.reason).toMatchObject({ status: 404 });
    expect(await sql`select id from ul_posts where slug = ${slug}`).toHaveLength(1);
  });

  test('deleting a post removes its relationships in the same transaction', async () => {
    const [meta] = await sql<{ id: number }[]>`
      insert into ${sql('ul_metas')} (name, slug, type, count, created_at, updated_at)
      values ('删除分类', 'delete-category', 'category', 0, 0, 0)
      on conflict (slug, type) do update set name = excluded.name
      returning id`;
    const postId = await createPost({
      title: '待删除',
      slug: `to-delete-${Date.now()}`,
      content: '内容',
      status: 'publish',
      type: 'post',
      category_ids: [Number(meta.id)],
    }, userId);

    await deletePost(postId);

    const [row] = await sql<{ id: number }[]>`select id from ${sql('ul_posts')} where id = ${postId}`;
    expect(row).toBeUndefined();
    const relations = await sql<{ post_id: number }[]>`
      select post_id from ${sql('ul_relationships')} where post_id = ${postId}`;
    expect(relations.length).toBe(0);
  });
});
