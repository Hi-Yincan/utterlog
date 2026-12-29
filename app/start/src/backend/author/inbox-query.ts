import { commentQuery, commentTarget, type CommentDetail, type CommentSummary, type CommentTarget,
  type InboxPage, type NoticeStatus } from '../../../../shared/api/inbox';
import { table } from '../config';
import { sql } from '../db/client';
import { runnerOne, type QueryRunner } from '../db/runner';
import { visiblePost } from '../services/publication';
import { digest, invalid, missing, parse } from './domain';
import type { Actor } from './sessions';
import { linkSettings, originalUrl, type LinkSettings } from './sources';

const pageSize=24;
export const mailEnabled=()=>process.env.AUTHOR_REPLY_MAIL==='1' && process.env.AUTHOR_WORKSPACE==='1';
export const maxAttempts=3;
export const targetOf=(kind:string,id:string)=>{
  if(!/^[1-9]\d{0,9}$/.test(id))invalid();
  return parse(commentTarget,{kind,id});
};
type ListRow={
  kind:CommentTarget['kind']; id:number; source_id:number; source_created:number; title:string;
  author_name:string; excerpt:string; created_at:string; status:CommentSummary['status'];
  deferred:boolean; has_draft:boolean; private:boolean; notice:NoticeStatus|null;
};
type ReadRow=ListRow & {
  content:string; draft:string; answered:boolean; revision:number; row_version:string; own:boolean;
  notice_id:string|null; attempts:number; delivered_at:string; address:string;
};

export const inboxJoins=(kind:CommentTarget['kind'])=>`
    left join ${table('author_inbox')} w on w.site=$1 and w.owner_id=$2 and w.kind='${kind}' and w.comment_id=c.id
    left join ${table('author_reply_notices')} n on n.site=$1 and n.owner_id=$2 and n.kind='${kind}' and n.comment_id=c.id`;

export function commentFrom(kind:CommentTarget['kind']){
  return (kind==='post'?`from ${table('comments')} c join ${table('posts')} p on p.id=c.post_id`:
    `from ${table('moment_comments')} c join ${table('moments')} p on p.id=c.moment_id`) +
    inboxJoins(kind)+`
      where p.author_id=$2 and c.id>0 and ${kind==='post'?
        `p.type='post' and ${visiblePost(3)}` : `p.visibility='public'`}`;
}

// Keep list and overview on the same scope. The long body, address and reply draft
// are never selected by the listing. The detail route independently checks ownership.
function projection(kind:CommentTarget['kind'],detail=false) {
  const post=kind==='post';
  const postFields=`p.title,p.slug,p.display_id,p.published_at::text,p.created_at as source_created,c.is_private as private`;
  const momentFields=`left(p.content,70) as title,'' as slug,null::int as display_id,null::text as published_at,
    p.created_at as source_created,false as private`;
  const own=post?`exists(select 1 from ${table('users')} u where u.id=c.user_id and u.role='admin')`:`c.is_admin`;
  const replied=post?`exists(select 1 from ${table('comments')} r join ${table('users')} u on r.user_id=u.id
    where r.post_id=p.id and r.parent_id=c.id and u.role='admin' and not r.is_ai_reply)`:
    `exists(select 1 from ${table('moment_comments')} r where r.moment_id=p.id and r.reply_to=c.id and r.is_admin)`;
  const fields=detail?`, c.content,c.xmin::text as row_version,coalesce(w.content,'') as draft,
    coalesce(w.revision,0) as revision, w.reply_id is not null or ${replied} as answered,
    ${own} as own, c.author_email as address, n.id as notice_id,n.attempts,n.updated_at as delivered_at`:'';
  return `select '${kind}'::text as kind,c.id,p.id as source_id,${post?postFields:momentFields},
      c.author_name,left(c.content,180) as excerpt,c.created_at,c.status,
      coalesce(w.deferred,false) and c.status='pending' as deferred,coalesce(w.content,'')<>'' as has_draft,n.status as notice
      ${fields} ${commentFrom(kind)}`;
}
const articleCategory=`(select m.slug from ${table('relationships')} r join ${table('metas')} m on m.id=r.meta_id
  where r.post_id=l.source_id and m.type='category' order by m.id limit 1)`;
const withCategory=(selection:string)=>`select l.*,case when l.kind='post' then ${articleCategory} end as category_slug from (${selection}) l`;

function summary(row:ListRow,actor:Actor,settings:LinkSettings):CommentSummary{
  const page=originalUrl(actor.site,row.kind,{...row,id:row.source_id,created_at:row.source_created},settings);
  return {
    kind:row.kind,id:row.id,sourceId:row.source_id,title:row.title,
    url:row.kind==='post'?page+'#comments-section':page,
    name:row.author_name || '访客',excerpt:row.excerpt,createdAt:Number(row.created_at),status:row.status,
    deferred:row.deferred,hasDraft:row.has_draft,private:row.private,notice:row.notice,
  };
}

export async function inbox(actor:Actor,search:URLSearchParams,db:QueryRunner=sql):Promise<InboxPage>{
  const {kind,bucket,page}=parse(commentQuery,Object.fromEntries(search));
  const settings=await linkSettings(db);
  const filters={
    pending:"status='pending'",deferred:"status='pending' and deferred",draft:'has_draft',
    approved:"status='approved'",spam:"status='spam'",trash:"status='trash'",
    notifications:"notice in ('failed','uncertain','queued','sending')",
  };
  const records=await db.unsafe<ListRow[]>(withCategory(`
    select * from (${projection('post')} union all ${projection('moment')}) combined
    where ($4='' or kind=$4) and ${filters[bucket]}
    order by created_at desc,kind,id desc offset $5 limit $6`)+' order by created_at desc,kind,id desc',
    [actor.site,actor.ownerId,settings.zone,kind??'',(page-1)*pageSize,pageSize+1]);
  return {items:records.slice(0,pageSize).map(row=>summary(row,actor,settings)),more:records.length>pageSize};
}

export function eligibleAddress(value:string|null,ownerEmail:string){
  const email=(value||'').trim().toLowerCase();
  return /^[^\s@<>,;:"\\()[\]\p{Cc}]+@[^\s@<>,;:"\\()[\]\p{Cc}]+\.[^\s@<>,;:"\\()[\]\p{Cc}]+$/u.test(email)
    && email!==ownerEmail.trim().toLowerCase();
}

export async function readComment(actor:Actor,target:CommentTarget,db:QueryRunner=sql,lock=false):Promise<CommentDetail>{
  const settings=await linkSettings(db);
  const post=target.kind==='post';
  if(lock){
    // Lock the comment first, matching the existing admin moderation order. Always
    // reread joins in a new statement after a concurrent writer has completed.
    const found=await runnerOne(db,`select c.id from ${table(post?'comments':'moment_comments')} c
      join ${table(post?'posts':'moments')} p on p.id=c.${post?'post_id':'moment_id'}
      where p.author_id=$1 and c.id=$2 for update of c,p`,[actor.ownerId,target.id]);
    if(!found)missing();
  }
  const where=post?' and c.id=$4':' and c.id=$4 and $3::text is not null';
  const row=await runnerOne<ReadRow>(db,withCategory(projection(target.kind,true)+where),
    [actor.site,actor.ownerId,settings.zone,target.id]);
  if(!row)missing();
  const item=summary(row,actor,settings);
  const mayReply=!item.private && !row.answered && !row.own && ['pending','approved'].includes(item.status);
  const enabled=mailEnabled();
  const delivery=row.notice_id && row.notice ? {
    id:row.notice_id,status:row.notice,updatedAt:Number(row.delivered_at),
    canRetry:enabled && row.notice==='failed' && row.attempts<maxAttempts && row.status==='approved',
  }:null;
  // Include the opaque row generation rather than the recipient address. Editing
  // an address or changing status in the same second invalidates the old version.
  const version=digest({item,owner:actor.ownerId,row:row.row_version,work:row.revision,answered:row.answered,delivery});
  return {...item,content:row.content,draft:row.draft,version,answered:row.answered,mayReply,
    mayNotify:enabled && mayReply && eligibleAddress(row.address,actor.email),delivery};
}
