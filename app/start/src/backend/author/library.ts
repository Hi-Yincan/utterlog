import { libraryQuery, type DocumentKind, type LibraryPage } from '../../../../shared/api/author';
import { table } from '../config';
import { sql } from '../db/client';
import { parse } from './domain';
import type { Actor } from './sessions';
import { linkSettings, originalUrl } from './sources';

const pageSize = 24;
type Entry = {
  kind: DocumentKind; id: number | null; document_id: string | null;
  live: boolean; working: boolean; title: string; excerpt: string; updated: number;
};

// Both the overview counts and the editable list have exactly the same scope.
export function libraryRows(view:'list'|'counts') {
  const zone=view==='list'?'$7':'$3';
  const work=view==='list'?"$4<>'published'":"true";
  return `originals as (
      select 'post'::text as kind, p.id, p.title, p.content, p.status='publish' as live, p.updated_at, p.created_at,
        p.slug, p.display_id, p.published_at
      from ${table('posts')} p where p.author_id=$2 and p.type='post' and coalesce(p.deleted_at,0)=0
        and coalesce(p.password,'')='' and coalesce(p.meta->>'visibility','public')='public'
        and p.status in ('publish','draft')
        and coalesce(p.published_at<=now() at time zone ${zone},p.created_at<=extract(epoch from now()),true)
      union all
      select 'moment',m.id,''::text,m.content,true,m.updated_at,m.created_at,'',m.display_id,null::timestamp
      from ${table('moments')} m where m.author_id=$2 and m.visibility='public'
    ), copies as (
      select d.document_id,d.kind,coalesce(d.post_id,d.moment_id) as id,d.updated_at,d.changed,d.draft
      from ${table('author_documents')} d where d.site=$1 and d.owner_id=$2
    ), combined as (
      select coalesce(o.kind,d.kind) as kind, o.id, d.document_id, o.live is true as live,
        d.changed is true as working, o.slug, o.display_id, o.created_at, o.published_at,
        case when d.changed and ${work} then d.draft->>'title' else o.title end as title,
        case when d.changed and ${work} then d.draft->>'content' else o.content end as content,
        case when d.changed and ${work} then d.updated_at else greatest(o.updated_at,o.created_at) end as updated
      from originals o full join copies d on o.kind=d.kind and o.id=d.id
      where o.id is not null or d.changed
    )`;
}

export async function documents(actor: Actor, search: URLSearchParams): Promise<LibraryPage> {
  const { page, kind, status, search: term } = parse(libraryQuery, Object.fromEntries(search));
  const settings = await linkSettings(sql);
  // Filter in the database. Keep full Markdown, password, authors and relationships out of list rows.
  // A pending edit is discoverable under both drafts and published, with the corresponding version first.
  const rows = await sql.unsafe<Entry[]>(`with ${libraryRows("list")}, limited as (
      select kind,id,document_id,live,working,slug,display_id,created_at,published_at::text,
        coalesce(title,'') as title,left(coalesce(content,''),120) as excerpt,updated
      from combined where ($3='' or kind=$3) and ($4='' or ($4='draft' and (working or not live)) or ($4='published' and live))
        and ($5='' or strpos(lower(title),lower($5))>0 or strpos(lower(content),lower($5))>0)
      order by updated desc,kind,id,document_id offset $6 limit $8
    )
    select l.*,case when kind='post' and live then (
      select m.slug from ${table('relationships')} r join ${table('metas')} m on r.meta_id=m.id
      where r.post_id=l.id and m.type='category' order by m.id limit 1
    ) end as category_slug
    from limited l order by updated desc,kind,id,document_id`,
    [actor.site, actor.ownerId, kind || '', status || '', term || '', (page - 1) * pageSize, settings.zone, pageSize + 1]);
  return {
    more: rows.length > pageSize,
    items: rows.slice(0, pageSize).map(row => ({
      kind: row.kind, documentId: row.document_id, sourceId: row.id, changed: row.working,
      title: row.title, excerpt: row.excerpt, updatedAt: Number(row.updated || 0),
      status: row.live ? 'published' : 'draft', url: row.live ? originalUrl(actor.site, row.kind, row, settings) : null,
    })),
  };
}
