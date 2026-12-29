import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import type { CommentTarget, NoticeStatus } from '../../../../shared/api/inbox';
import { config, table } from '../config';
import { sql } from '../db/client';
import { nowUnix } from '../db/helpers';
import { runnerOne, type QueryRunner } from '../db/runner';
import { optionValue } from '../db/options';
import { deliveryRejected, sendConfiguredEmail } from '../email';
import { commentReplyUnsubscribeUrl } from '../email/comment-reply-unsubscribe';
import { commentReplyEmail, emailSite } from '../email/templates';
import { visiblePost } from '../services/publication';
import { needDevice } from './confirmation';
import { digest, reject, stale } from './domain';
import { eligibleAddress, mailEnabled, maxAttempts } from './inbox-query';
import { linkSettings, originalUrl } from './sources';
import type { Actor } from './sessions';

type Scope={site:string;ownerId:number;deviceId:string|null};
type Message={
  address:string;recipient:string;original:string;original_at:string;content:string;created_at:string;
  name:string;email:string;source_id:number;title:string;source_created:number;
};
type Packet=Message & {url:string;kind:CommentTarget['kind']};
type NoticeRow={
  id:string;site:string;owner_id:number;device_id:string|null;comment_id:number;reply_id:number;
  kind:CommentTarget['kind'];fingerprint:string;status:NoticeStatus;attempts:number;
};
type Transport=(packet:Packet,id:string)=>Promise<void>;
const off=()=>reject(409,'MAIL_UNAVAILABLE','无法发送通知，请重新核对评论和邮件设置');

// Rebuild from approved, still visible records. No address, reply text or original
// content is copied into the outbox, the operation receipt, or a client-side task.
async function packet(db:QueryRunner,scope:Scope,target:CommentTarget,replyId:number):Promise<Packet|null>{
  if(!scope.deviceId || !mailEnabled() || scope.site!==config.appUrl.replace(/\/$/,''))return null;
  const settings=await linkSettings(db);
  const post=target.kind==='post';
  const entries=table(post?'comments':'moment_comments');
  const field=post?'post_id':'moment_id';
  const original=post?`p.title,p.slug,p.display_id,p.published_at::text,(select m.slug from ${table('relationships')} x
    join ${table('metas')} m on m.id=x.meta_id where x.post_id=p.id and m.type='category' order by m.id limit 1) as category_slug`:
    `left(p.content,40) as title`;
  const check=post?`p.type='post' and ${visiblePost(6)} and not c.is_private and not r.is_private
      and r.user_id=$2 and r.parent_id=c.id and not exists(select 1 from ${table('users')} a where a.id=c.user_id and a.role='admin')`:
    `p.visibility='public' and not c.is_admin and r.is_admin and r.reply_to=c.id and $6::text is not null`;
  const row=await runnerOne<Message>(db,`select c.author_email as address,c.author_name as recipient,
      c.content as original,c.created_at as original_at,r.content,r.created_at,r.author_name as name,u.email,
      p.id as source_id,p.created_at as source_created,${original}
    from ${entries} c join ${entries} r on r.${field}=c.${field} and r.id=$4
      join ${table(post?'posts':'moments')} p on p.id=c.${field} and p.author_id=$2
      join ${table('users')} u on u.id=$2 and u.status='active' and u.role='admin'
      join ${table('author_sessions')} s on s.owner_id=u.id and s.id=$5 and s.site=$1
    where c.id=$3 and c.status='approved' and r.status='approved' and s.revoked_at is null
      and s.expires_at>extract(epoch from clock_timestamp()) and s.token_version=coalesce(u.token_version,0) and ${check}`,
    [scope.site,scope.ownerId,target.id,replyId,scope.deviceId,settings.zone]);
  if(!row || !eligibleAddress(row.address,row.email))return null;
  const page=originalUrl(scope.site,target.kind,{...row,id:row.source_id,created_at:row.source_created},settings);
  return {...row,url:post?page+'#comments-section':page,kind:target.kind};
}

export async function queueNotice(tx:TransactionSql,actor:Actor,target:CommentTarget,replyId:number){
  const device=needDevice(actor);
  const value=await packet(tx,actor,target,replyId);
  if(!value)return off();
  const id=randomUUID();
  await tx.unsafe(`insert into ${table('author_reply_notices')}
    (id,site,owner_id,kind,comment_id,reply_id,device_id,fingerprint,status,updated_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,'queued',$9)`,
    [id,actor.site,actor.ownerId,target.kind,target.id,replyId,device,digest(value),nowUnix()]);
  return id;
}

export async function retryNotice(tx:TransactionSql,actor:Actor,target:CommentTarget,id:string){
  if(!mailEnabled())off();
  const device=needDevice(actor);
  const current=await runnerOne<NoticeRow>(tx,`select * from ${table('author_reply_notices')}
    where site=$1 and owner_id=$2 and kind=$3 and comment_id=$4 and id=$5 and status='failed' and attempts<$6 for update`,
    [actor.site,actor.ownerId,target.kind,target.id,id,maxAttempts]);
  if(!current)return stale();
  const value=await packet(tx,actor,target,current.reply_id);
  if(!value || digest(value)!==current.fingerprint)return stale();
  await tx.unsafe(`update ${table('author_reply_notices')} set status='queued',updated_at=$2,device_id=$3 where id=$1`,
    [id,nowUnix(),device]);
  return current.reply_id;
}

// An unavailable or malformed opt-out list must never be treated as consent.
// Read it directly to see changes from another service process immediately.
async function acceptsReplies(address:string){
  const row=await runnerOne<{value:string}>(sql,
    `select value from ${table('options')} where name='comment_reply_optouts_v1'`);
  if(!row)return true;
  const rules=JSON.parse(row.value) as unknown;
  return !!rules && typeof rules==='object' && !Array.isArray(rules) && !Object.hasOwn(rules,address.trim().toLowerCase());
}

async function deliver(item:Packet,id:string){
  const address=item.address.trim().toLowerCase();
  const site=await emailSite();
  const siteName=await optionValue('site_title','Utterlog');
  const html=commentReplyEmail(site,{
    ...(item.kind==='moment'?{sourceLabel:'说说'}:{}),
    originalContent:item.original.slice(0,300),replyContent:item.content.slice(0,500),
    recipientName:item.recipient || '你好',recipientEmail:address,replierName:item.name,replierEmail:item.email,
    originalAt:Number(item.original_at),replyAt:Number(item.created_at),postTitle:item.title,postUrl:item.url,
    unsubscribeUrl:await commentReplyUnsubscribeUrl(new URL(item.url).origin,address),
  });
  await sendConfiguredEmail(address,'你的评论收到了回复 - '+siteName,html,id);
}

// Claim outside external I/O. A crash or timeout after handoff is not proof of
// failure. Only an explicit retry can return a definitively rejected job to queued.
export async function deliverNotice(id:string,transport:Transport=deliver){
  if(!mailEnabled())return;
  const row=await runnerOne<NoticeRow>(sql,`update ${table('author_reply_notices')}
    set status='sending',updated_at=$2,attempts=attempts+1 where id=$1 and status='queued' and attempts<$3
    and site=$4 returning *`,[id,nowUnix(),maxAttempts,config.appUrl.replace(/\/$/,'')]);
  if(!row)return;
  let status:NoticeStatus='skipped';
  let sent=false;
  try{
    const value=await packet(sql,{site:row.site,ownerId:row.owner_id,deviceId:row.device_id},
      {kind:row.kind,id:row.comment_id},row.reply_id);
    if(value && digest(value)===row.fingerprint && await acceptsReplies(value.address) && mailEnabled()){
      sent=true;
      await transport(value,id);
      status='sent';
    }
  } catch(error){
    status=!sent || deliveryRejected(error)?'failed':'uncertain';
  }
  await sql.unsafe(`update ${table('author_reply_notices')} set status=$2,updated_at=$3
    where id=$1 and status='sending' and attempts=$4`,[id,status,nowUnix(),row.attempts]);
  return status;
}

let draining=false;
export async function drainNotices(){
  if(draining || !mailEnabled())return;
  draining=true;
  try{
    const now=nowUnix(),site=config.appUrl.replace(/\/$/,'');
    await sql.unsafe(`update ${table('author_reply_notices')} set status='uncertain',updated_at=$1
      where site=$2 and status='sending' and updated_at<$3`,[now,site,now-900]);
    const rows=await sql.unsafe<{id:string}[]>(`select id from ${table('author_reply_notices')}
      where site=$1 and status='queued' order by updated_at,id limit 12`,[site]);
    for(const row of rows)await deliverNotice(row.id);
  } catch{console.warn('[author] 通知任务本次未完成');}
  finally{draining=false;}
}
