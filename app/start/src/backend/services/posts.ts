import { tableColumns } from '../db/columns';
import { normalizeJsonbValue, simpleSlug } from './record-values';
import { updateVisitCounts } from './footprint-store';
import { savePostAssociations, updateMetaCounts } from './post-associations';
import { config, table } from '../config';
import { sql } from '../db/client';
import { exec, many, nowUnix, one } from '../db/helpers';
import { optionValue, saveOption } from '../db/options';
import { runnerOne, type QueryRunner } from '../db/runner';
import {
  DISPLAY_ID_REMAP_OPTION,
  parseDisplayIdRemap,
  rewriteInternalArchiveLinks,
  type DisplayIdRemap,
} from './display-id-links';
import { sendPostPublishedTelegram } from '../telegram';
import { sendPostPublishedWechat } from '../wechat';
import { readResolvedOptionMap } from './options';
import { stripMarkdownExcerpt } from '../public-post-fields';
import { publishedWallClockParts } from '../wall-clock';

export class PostServiceError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const updateProtectedColumns = new Set(['id', 'display_id', 'created_at', 'author_id']);

/**
 * 文章字数：中文按字、英文按词（与 WP 原主题 footer_content_stats 同口径）。
 *
 * 这条规则是站点唯一的字数口径 —— 存稿、导入、同步重写、后台「重建统计」
 * 都必须走它，否则 posts.word_count 会各写各的，首页/页脚的总字数就成了
 * 几个互不相干的口径拼起来的数。
 */
export function contentWordCount(content: string) {
  const text = stripMarkdownExcerpt(content, Number.MAX_SAFE_INTEGER);
  const cjk = text.match(/[\u3400-\u9fff]/g)?.length || 0;
  const words = text.replace(/[\u3400-\u9fff]/g, ' ').match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g)?.length || 0;
  return cjk + words;
}

function formatWallClockInTimeZone(date: Date, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const part = (type: string) => parts.find((item) => item.type === type)?.value || '00';
    return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}`;
  } catch {
    return date.toISOString().slice(0, 19);
  }
}

async function siteWallClockNow() {
  const timeZone = (await optionValue('site_timezone', 'Asia/Shanghai')).trim() || 'Asia/Shanghai';
  return formatWallClockInTimeZone(new Date(), timeZone);
}

async function normalizePublishedAtInput(value: unknown) {
  if (typeof value !== 'string') return value;
  const input = value.trim();
  // Current admin sends the datetime-local wall-clock value unchanged. Older
  // tabs converted it with toISOString(), so repair only explicit UTC/offset
  // inputs before PostgreSQL drops their offset for a naive timestamp column.
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(input)) return value;
  const instant = new Date(input);
  if (Number.isNaN(instant.getTime())) return value;
  const timeZone = (await optionValue('site_timezone', 'Asia/Shanghai')).trim() || 'Asia/Shanghai';
  return formatWallClockInTimeZone(instant, timeZone);
}

export function normalizePostInput(body: Record<string, unknown>, forCreate = false) {
  const next = { ...body };
  if (forCreate && !next.type) next.type = 'post';
  if (!next.slug && next.title) next.slug = simpleSlug(next.title);
  if (typeof next.content === 'string') {
    next.word_count = contentWordCount(next.content);
    if (!String(next.excerpt || '').trim()) next.excerpt = stripMarkdownExcerpt(next.content, 200);
  }
  if (String(next.excerpt || '').trim()) next.ai_summary = String(next.excerpt || '').trim();
  if (Object.prototype.hasOwnProperty.call(next, 'meta')) next.meta = normalizeJsonbValue(next.meta);
  return next;
}

/** 库里实际存在的表（迁移没跑到的老库会缺表，缺的那张只能跳过）。 */
async function existingTables(names: string[]) {
  const rows = await many<{ table_name: string }>(
    `select table_name from information_schema.tables where table_schema = 'public' and table_name = any($1::text[])`,
    [names.map((name) => table(name))],
  );
  return new Set(rows.map((row) => row.table_name));
}

async function syncPostsSequence() {
  await exec(
    `select setval(pg_get_serial_sequence($1, 'id'), greatest((select coalesce(max(id), 1) from ${table('posts')} where id > 0), 1), true)`,
    [table('posts')],
  ).catch(() => {});
}

async function nextPostId(runner: QueryRunner, publicPost: boolean) {
  const query = publicPost
    ? `select (coalesce(max(id), 0) + 1)::text as id from ${table('posts')} where id > 0`
    : `select (coalesce(min(id), 0) - 1)::text as id from ${table('posts')} where id < 0`;
  const row = await runnerOne<{ id: string }>(runner, query);
  return Number(row?.id || (publicPost ? 1 : -1));
}

/**
 * 正文里可能带编号链接的列。留言板的留言存在 comments 里，一并覆盖。
 */
const LINK_BEARING_COLUMNS: { table: string; column: string }[] = [
  { table: 'posts', column: 'content' },
  { table: 'posts', column: 'excerpt' },
  { table: 'comments', column: 'content' },
  { table: 'moments', column: 'content' },
  { table: 'moment_comments', column: 'content' },
];

/**
 * 编号（display_id）= 文章的对外编号，一经分配就固定。
 *
 * 编号跟数据库主键（id）分开：主键是历史遗留 —— 草稿用负数号、留言板线程占过
 * 一个正号，所以主键允许有洞。编号则是一条都不会变：发布一篇新文章，编号接着
 * 往下编（70、71……），前面 69 篇文章的编号和链接一律不动 —— 谁也不会因为
 * 后来发了新文章而点不开旧链接。
 *
 * 留言板是站内唯一另一个已发布条目（type='guestbook'），它的编号恒为 0，
 * 既不占号也不进文章数。
 *
 * resequenceDisplayIds() 是维护用的应急工具：真需要整体重排时手工跑一次，
 * 它会把正文里的站内编号链接一起改掉。平时不自动调用。
 */
export async function resequenceDisplayIds() {
  const posts = table('posts');
  const siteHost = await optionValue('site_url', '');
  let changed: DisplayIdRemap = {};
  await sql.begin(async (tx) => {
    await tx.unsafe(`select pg_advisory_xact_lock(hashtext($1))`, ['utterlog:post-id']);
    // 重排前的编号
    const before = await tx.unsafe<{ id: number; display_id: number }[]>(
      `select id, coalesce(display_id, 0) as display_id from ${posts}
        where type = 'post' and status = 'publish' and deleted_at = 0`,
    );
    // 先把编号挪到负数（唯一索引只覆盖 display_id > 0），再按发布时间重排 ——
    // 这样重排过程中不会撞上「同 type 下编号唯一」那条唯一索引。
    await tx.unsafe(
      `update ${posts} set display_id = -id where display_id > 0 and type = 'post' and status = 'publish'`,
    );
    await tx.unsafe(
      `with ordered as (
         select id, row_number() over (order by coalesce(published_at, to_timestamp(created_at)) asc, id asc)::int as n
           from ${posts} where type = 'post' and status = 'publish' and deleted_at = 0
       ) update ${posts} p set display_id = o.n from ordered o where p.id = o.id`,
    );
    // 重排后的编号
    const after = await tx.unsafe<{ id: number; display_id: number }[]>(
      `select id, coalesce(display_id, 0) as display_id from ${posts}
        where type = 'post' and status = 'publish' and deleted_at = 0`,
    );
    const afterById = new Map(after.map((row) => [Number(row.id), Number(row.display_id)]));
    const moved: DisplayIdRemap = {};
    for (const row of before) {
      const next = afterById.get(Number(row.id));
      const previous = Number(row.display_id);
      if (next && previous > 0 && next !== previous) moved[String(previous)] = next;
    }
    changed = moved;
    // 正文里的站内编号链接跟着改，否则链接会指到别的文章上。
    if (Object.keys(moved).length) {
      for (const target of LINK_BEARING_COLUMNS) {
        const name = table(target.table);
        const rows = await tx.unsafe<{ id: number; text: string }[]>(
          `select id, coalesce(${target.column}, '') as text from ${name}
            where coalesce(${target.column}, '') ~ '/archives/[0-9]+'`,
        ).catch(() => []);
        for (const row of rows) {
          const next = rewriteInternalArchiveLinks(row.text, moved, siteHost);
          if (next !== row.text) {
            await tx.unsafe(
              `update ${name} set ${target.column} = $1::text where id = $2`,
              [next, Number(row.id)],
            );
          }
        }
      }
    }
  }).catch(() => {});
  // 历史编号 → 当前编号：既给正文里「早于本次重排写的链接」做参照，
  // 也给以后要做的旧链接 301 跳转表留底。
  const previous = parseDisplayIdRemap(await optionValue(DISPLAY_ID_REMAP_OPTION, ''));
  if (Object.keys(previous).length && Object.keys(changed).length) {
    const merged: DisplayIdRemap = {};
    for (const [key, value] of Object.entries(previous)) {
      merged[key] = changed[String(value)] ?? value;
    }
    await saveOption(DISPLAY_ID_REMAP_OPTION, JSON.stringify(merged)).catch(() => {});
  }
}

function postColumnPlaceholder(key: string, value: unknown, index: number) {
  const placeholder = `$${index + 1}`;
  // Keep pre-serialized JSON from being encoded again by postgres.js.
  if (key === 'meta') return `${placeholder}::text::jsonb`;
  // postgres.js encodes ISO-looking strings as timestamps. For PostgreSQL's
  // naive published_at column that silently shifts a Beijing wall-clock value
  // by eight hours, so bind strings as text before the explicit SQL cast.
  return key === 'published_at' && typeof value === 'string'
    ? `${placeholder}::text::timestamp without time zone`
    : placeholder;
}

/**
 * 分配下一个编号：接着当前最大编号往下编。
 *
 * 文章 ID 固定，所以新文章只能接在末尾 —— 已发布文章的链接永远不会被顶掉。
 * 取号与写号放在同一个事务里、加同一把 advisory lock，避免并发发布撞号。
 */
export async function assignNextDisplayId(postId: number) {
  return sql.begin(async (tx) => {
    await tx.unsafe(`select pg_advisory_xact_lock(hashtext($1))`, ['utterlog:post-id']);
    const next = await nextDisplayId(tx);
    await tx.unsafe(`update ${table('posts')} set display_id = $1 where id = $2`, [next, postId]);
    return next;
  });
}

/** 当前最大编号 + 1（调用方必须已经持有 utterlog:post-id 这把锁）。 */
async function nextDisplayId(runner: QueryRunner) {
  const row = await runnerOne<{ id: string }>(
    runner,
    `select (coalesce(max(display_id), 0) + 1)::text as id from ${table('posts')} where display_id > 0`,
  );
  return Number(row?.id || 1);
}

const relations = ['relationships', 'post_footprints', 'post_episodes', 'post_meta', 'comments'];

// The destination columns come only from the installed schema. Copying a draft inside
// PostgreSQL keeps its timestamps, embedding and extension fields out of the JS process.
async function insertPost(tx: QueryRunner, columns: Set<string>, data: Record<string, unknown>, source?: number) {
  const names: string[] = [];
  const expressions: string[] = [];
  const values: unknown[] = [];
  for (const key of columns) {
    if (!/^[a-z_][a-z_0-9]*$/i.test(key)) continue;
    if (Object.hasOwn(data, key)) {
      const value = data[key];
      expressions.push(postColumnPlaceholder(key, value, values.length));
      values.push(key === 'meta' ? normalizeJsonbValue(value) : value ?? null);
    } else if (source !== undefined) {
      expressions.push(`"${key}"`);
    } else continue;
    names.push(`"${key}"`);
  }
  const from = source === undefined ? '' : ` from ${table('posts')} where id = $${values.push(source)}`;
  await tx.unsafe(`insert into ${table('posts')} (${names.join(', ')}) select ${expressions.join(', ')}${from}`, values as any[]);
}

async function createPostRecord(body: Record<string, unknown>, userId: number) {
  const columns = await tableColumns('posts');
  const now = nowUnix();
  const type = String(body.type || 'post');
  const status = String(body.status || 'draft');
  const publicPost = type === 'post' && status === 'publish';
  // Assign the primary key and permanent display number under the same transaction lock.
  const id = await sql.begin(async tx => {
    await tx.unsafe(`select pg_advisory_xact_lock(hashtext($1))`, ['utterlog:post-id']);
    const nextId = await nextPostId(tx, publicPost);
    await insertPost(tx, columns, {
      ...body, id: nextId, display_id: publicPost ? await nextDisplayId(tx) : 0,
      type, status, author_id: body.author_id || userId || 1,
      created_at: body.created_at ?? now, updated_at: body.updated_at ?? now,
    });
    await savePostAssociations(tx, nextId, body);
    return nextId;
  });
  if (publicPost) await syncPostsSequence();
  return id;
}

async function updatePostColumns(tx: QueryRunner, columns: Set<string>, id: number, body: Record<string, unknown>) {
  const entries = Object.entries({ ...body, updated_at: nowUnix() })
    .filter(([key]) => columns.has(key) && !updateProtectedColumns.has(key));
  if (!entries.length) return;
  const values = entries.map(([key, value]) => key === 'meta' ? normalizeJsonbValue(value) : value ?? null);
  await tx.unsafe(
    `update ${table('posts')} set ${entries.map(([key, value], index) => `${key} = ${postColumnPlaceholder(key, value, index)}`).join(', ')} where id = $${entries.length + 1}`,
    [...values, id] as any[],
  );
}

async function updatePostRecord(postId: number, body: Record<string, unknown>) {
  const [columns, present, publishedAt] = await Promise.all([
    tableColumns('posts'),
    postId < 0 ? existingTables(relations) : null,
    body.status === 'publish' && !body.published_at ? siteWallClockNow() : null,
  ]);
  const result = await sql.begin(async tx => {
    if (postId < 0) await tx.unsafe(`select pg_advisory_xact_lock(hashtext($1))`, ['utterlog:post-id']);
    const existing = await runnerOne<{ type: string; status: string; published_at: unknown; slug: string }>(tx,
      `select type, status, published_at, slug from ${table('posts')} where id = $1 for update`, [postId],
    );
    if (!existing) throw new PostServiceError(404, 'NOT_FOUND', '文章不存在');
    const type = String(body.type || existing.type || 'post');
    const status = String(body.status || existing.status || 'draft');
    if (existing.status === 'draft' && publishedAt && !existing.published_at) body.published_at = publishedAt;
    let id = postId;
    if (present && type === 'post' && status === 'publish') {
      id = await nextPostId(tx, true);
      const displayId = await nextDisplayId(tx);
      await tx.unsafe(`update ${table('posts')} set slug = $1 where id = $2`, [`__draft_released_${Math.abs(postId)}_${Date.now()}`, postId]);
      await insertPost(tx, columns, {
        slug: existing.slug, ...body, id, display_id: displayId, type, status, updated_at: nowUnix(),
      }, postId);
      for (const name of relations) {
        if (present.has(table(name))) await tx.unsafe(`update ${table(name)} set post_id = $1 where post_id = $2`, [id, postId]);
      }
      // A draft can have an uncommitted author copy. Preserve its identity and leave the old
      // baseline intact so that a device must reconcile this concurrent desktop publication.
      await tx.unsafe(`update ${table('author_documents')} set post_id = $1 where post_id = $2`, [id, postId]);
      await tx.unsafe(`delete from ${table('posts')} where id = $1`, [postId]);
    } else {
      await updatePostColumns(tx, columns, postId, { ...body, type, status });
    }
    await savePostAssociations(tx, id, body);
    return { id, notify: existing.status !== 'publish' && status === 'publish' && type === 'post' };
  });
  if (result.id !== postId) await syncPostsSequence();
  return result;
}

export function postPath(post: Record<string, unknown>, template: string, timeZone: string) {
  const rawDate = post.published_at || (Number(post.created_at || 0) > 0 ? new Date(Number(post.created_at) * 1000) : new Date());
  // published_at 是 `timestamp without time zone`，存的是站点墙上时间。
  // postgres.js 按进程本地时区把它读成 Date（服务器 UTC），再按站点时区换算
  // 会凭空多出 8 小时，日期型固定链接（/%year%/%month%/%day%/）就指到错的日子。
  const parts = publishedWallClockParts(rawDate, timeZone);
  const pad2 = (value: number) => String(value).padStart(2, '0');
  const path = (template.trim() || '/posts/%postname%')
    .replace(/%postname%/g, encodeURIComponent(String(post.slug || post.id || '')))
    .replace(/%post_id%/g, String(post.id || ''))
    .replace(/%display_id%/g, String(post.display_id || post.id || ''))
    .replace(/%year%/g, parts ? String(parts.year) : '')
    .replace(/%month%/g, parts ? pad2(parts.month) : '')
    .replace(/%day%/g, parts ? pad2(parts.day) : '')
    .replace(/%category%/g, encodeURIComponent(String(post.category_slug || 'uncategorized')));
  return path.startsWith('/') ? path : `/${path}`;
}

async function notifyPublished(postId: number) {
  const options: Record<string, string> = await readResolvedOptionMap(false).catch(() => ({}));
  const post = await one<Record<string, unknown>>(
    // 显式列清单：发通知只需要标题与拼链接要用的几个字段。整行查会把
    // embedding（1536 维向量）这些用不上的东西也一起捞出来。
    `select p.id, p.title, p.slug, p.display_id, p.type, p.status, p.published_at, p.created_at,
            coalesce((select m.slug from ${table('relationships')} r join ${table('metas')} m on m.id = r.meta_id
     where r.post_id = p.id and m.type = 'category' order by m.id asc limit 1), '') as category_slug
     from ${table('posts')} p where p.id = $1`, [postId],
  ).catch(() => null);
  if (!post || post.status !== 'publish' || (post.type && post.type !== 'post')) return;
  const path = postPath(post, options.permalink_structure || '/posts/%postname%', options.site_timezone || 'Asia/Shanghai');
  const origin = String(options.site_url || config.appUrl || '').replace(/\/+$/, '');
  void sendPostPublishedTelegram({ title: String(post.title || '未命名文章'), url: origin ? `${origin}${path}` : path });
  void sendPostPublishedWechat({ title: String(post.title || '未命名文章'), url: origin ? `${origin}${path}` : path });
}

export async function createPost(body: Record<string, unknown>, userId: number) {
  const normalized = normalizePostInput(body, true);
  if (normalized.published_at) normalized.published_at = await normalizePublishedAtInput(normalized.published_at);
  if (normalized.status === 'publish' && !normalized.published_at) normalized.published_at = await siteWallClockNow();
  const id = await createPostRecord(normalized, userId);
  if (normalized.status === 'publish' && normalized.type === 'post') await notifyPublished(id);
  return id;
}

export async function updatePost(id: number, body: Record<string, unknown>) {
  if (!Number.isInteger(id) || id === 0) throw new PostServiceError(400, 'BAD_REQUEST', '文章 ID 无效');
  const normalized = normalizePostInput(body);
  if (normalized.published_at) normalized.published_at = await normalizePublishedAtInput(normalized.published_at);
  const result = await updatePostRecord(id, normalized);
  if (result.notify) await notifyPublished(result.id);
  return result.id;
}

export async function deletePost(id: number) {
  if (!Number.isInteger(id) || id === 0) throw new PostServiceError(400, 'BAD_REQUEST', '文章 ID 无效');
  const present = await existingTables(relations);
  await sql.begin(async tx => {
    const existing = await runnerOne(tx, `select id from ${table('posts')} where id = $1 for update`, [id]);
    if (!existing) throw new PostServiceError(404, 'NOT_FOUND', '文章不存在');
    for (const name of relations) {
      if (!present.has(table(name))) continue;
      const column = name === 'relationships' ? 'meta_id' : name === 'post_footprints' ? 'place_id' : '';
      const rows = await tx.unsafe<{ id: number }[]>(
        `delete from ${table(name)} where post_id = $1${column ? ` returning ${column} as id` : ''}`, [id],
      );
      if (name === 'relationships') await updateMetaCounts(tx, rows.map(row => row.id));
      if (name === 'post_footprints') await updateVisitCounts(tx, rows.map(row => row.id).filter(Boolean));
    }
    await tx.unsafe(`delete from ${table('posts')} where id = $1`, [id]);
  });
}
