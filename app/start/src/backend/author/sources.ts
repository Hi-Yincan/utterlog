import type { AuthorDraft, DocumentKind, DocumentSource } from '../../../../shared/api/author';
import { authorDraft } from '../../../../shared/api/author';
import { table } from '../config';
import { runnerOne, type QueryRunner } from '../db/runner';
import { postPath } from '../services/post-path';
import { digest, missing, reject } from './domain';
import type { Actor } from './sessions';

export type LinkSettings = { template: string; zone: string };
export async function linkSettings(tx: QueryRunner): Promise<LinkSettings> {
  const options = await runnerOne<{ template: string; zone: string }>(tx, `select
      max(value) filter(where name='permalink_structure') as template,
      max(value) filter(where name='site_timezone') as zone
    from ${table('options')} where name in ('permalink_structure','site_timezone')`);
  const zone = options?.zone || 'Asia/Shanghai';
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); }
  catch { reject(409, 'INVALID_ZONE', '请在完整后台核对站点时区'); }
  return { template: options?.template || '/posts/%postname%', zone };
}

export function originalUrl(site: string, kind: DocumentKind, row: Record<string, unknown>, settings: LinkSettings) {
  const path = kind === 'moment' ? '/moments#moment-' + row.id : postPath(row, settings.template, settings.zone);
  const url = new URL(path, site);
  if (url.origin !== site || url.username || url.password) reject(409, 'INVALID_LINK', '请在完整后台检查固定链接');
  return url.href;
}

type LivePost = {
  id: number; title: string; content: string | null; status: string; slug: string; updated_at: number; display_id: number;
  cover_url: string | null; published_at: string | null; created_at: number; locked: boolean;
  scheduled: boolean; category_slug: string; tags: string[]; categories: number[];
};
type LiveMoment = { id: number; content: string; images: string[]; image_alts: string[]; visibility: string; updated_at: number; created_at: number };

function sourceData(id: number, status: DocumentSource['status'], url: string | null,
  data: AuthorDraft, row: LivePost | LiveMoment): DocumentSource {
  const draft = authorDraft.safeParse(data);
  const version = digest(row);
  const updatedAt = row.updated_at || row.created_at || 0;
  if (status === 'restricted' || !draft.success) return { id, status: 'restricted', version, updatedAt, url: null, draft: null };
  return { id, status, version, updatedAt, url, draft: draft.data };
}

export async function readSource(tx: QueryRunner, actor: Pick<Actor,'site' | 'ownerId'>, kind: DocumentKind, id: number,
  lock = false, settings?: LinkSettings): Promise<DocumentSource> {
  const options = settings || await linkSettings(tx);
  if (kind === 'moment') {
    const row = await runnerOne<LiveMoment>(tx, `select id,content,images,image_alts,visibility,updated_at,created_at
      from ${table('moments')} where id=$1 and author_id=$2 ${lock ? 'for update' : ''}`, [id, actor.ownerId]);
    if (!row) missing();
    const visible = row.visibility === 'public';
    return sourceData(id, visible ? 'published' : 'restricted',
      visible ? originalUrl(actor.site, kind, row, options) : null, {
        title: '', content: row.content, categoryIds: [], tags: [],
        images: (row.images || []).map((url,i) => ({ url, alt: row.image_alts?.[i] || '', cover: false })),
      }, row);
  }

  // Fetch relations after acquiring the source lock. PostgreSQL can return a newer locked row
  // while correlated reads still see the old statement snapshot under READ COMMITTED.
  const row = await runnerOne<LivePost>(tx, `select id,title,content,status,slug,updated_at,display_id,cover_url,created_at,
      (coalesce(password,'')<>'' or coalesce(meta->>'visibility','public')<>'public') as locked, published_at::text as published_at,
      coalesce(published_at > (clock_timestamp() at time zone $3), created_at>extract(epoch from now()),false) as scheduled
    from ${table('posts')} where id=$1 and author_id=$2 and type='post' and coalesce(deleted_at,0)=0
    ${lock ? 'for update' : ''}`, [id, actor.ownerId, options.zone]);
  if (!row) missing();
  const terms = await tx.unsafe<{ id: number; type: string; name: string; slug: string }[]>(`select m.id,m.type,m.name,m.slug
    from ${table('relationships')} r join ${table('metas')} m on r.meta_id=m.id
    where r.post_id=$1 and m.type in ('category','tag') order by m.id ${lock ? 'for share of r, m' : ''}`, [id]);
  row.tags = terms.filter(t => t.type === 'tag').map(t => t.name);
  row.categories = terms.filter(t => t.type === 'category').map(t => t.id);
  row.category_slug = terms.find(t => t.type === 'category')?.slug || '';
  const restricted = row.locked || row.scheduled || !['draft', 'publish'].includes(row.status);
  const status = restricted ? 'restricted' : row.status === 'publish' ? 'published' : 'draft';
  const url = status === 'published' ? originalUrl(actor.site, kind, row, options) : null;
  return sourceData(id, status, url, {
    title: row.title, content: row.content || '', categoryIds: row.categories, tags: row.tags,
    images: row.cover_url ? [{ url: row.cover_url, alt: '', cover: true }] : [],
  }, row);
}

export function editable(source: DocumentSource): AuthorDraft {
  if (!source.draft || source.status === 'restricted' || source.status === 'removed') {
    reject(409, 'FULL_EDITOR_REQUIRED', '原文含特殊设置或已移除，请到完整后台处理');
  }
  return source.draft;
}
