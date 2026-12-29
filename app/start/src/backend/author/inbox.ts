import type { TransactionSql } from 'postgres';
import { commentTag, refFor, type CommentDetail, type CommentTarget, type ConfirmDecision, type DecisionInput,
  type ReplyDraft, type ReviewDecision } from '../../../../shared/api/inbox';
import { decisionState } from '../../../../shared/comment-target';
import { table } from '../config';
import { nowUnix } from '../db/helpers';
import { insertAuthorReply } from '../services/author-replies';
import { recountPosts } from '../services/comments';
import { issueConfirmation, needDevice, takeConfirmation } from './confirmation';
import { invalid, reject, stale } from './domain';
import { readComment } from './inbox-query';
import { queueNotice, retryNotice } from './notifications';
import { commitOnce } from './operations';
import { authorized, type Actor } from './sessions';

const subject=(target:CommentTarget)=>'comment:'+refFor(target);
async function checked(tx:TransactionSql,actor:Actor,target:CommentTarget,expected:string){
  const current=await readComment(actor,target,tx,true);
  if(commentTag(current.version)!==expected)stale();
  return current;
}

async function updateWork(tx:TransactionSql,actor:Actor,target:CommentTarget,next:ReplyDraft,replyId?:number){
  await tx.unsafe(`insert into ${table('author_inbox')} as w
      (site,owner_id,kind,comment_id,revision,content,deferred,reply_id,updated_at)
    values ($1,$2,$3,$4,1,$5,$6,$7,$8)
    on conflict(site,owner_id,kind,comment_id) do update set
      revision=w.revision+1,content=excluded.content,deferred=excluded.deferred,
      reply_id=coalesce(excluded.reply_id,w.reply_id),updated_at=excluded.updated_at`,
    [actor.site,actor.ownerId,target.kind,target.id,next.content,next.deferred,replyId??null,nowUnix()]);
}

export function saveReply(actor:Actor,target:CommentTarget,expected:string,key:string,input:ReplyDraft) {
  return commitOnce(actor,key,{action:'draftReply',target,expected,input},async tx=>{
    const current=await checked(tx,actor,target,expected);
    if(input.deferred && current.status!=='pending')stale();
    if(input.content && !current.mayReply && input.content!==current.draft)
      reject(409,'REPLY_BLOCKED','当前评论不可直接回复');
    if(target.kind==='moment' && input.content.length>1000)reject(400,'TOO_LONG','说说回复最多 1,000 个字符');
    await updateWork(tx,actor,target,input);
    const saved=await readComment(actor,target,tx);
    return {action:'draftReply',kind:target.kind,commentId:target.id,version:saved.version};
  });
}

function intent(actor:Actor,entry:CommentDetail,input:DecisionInput){
  const {action,notify}=input;
  const active=entry.status==='pending' || entry.status==='approved';
  if(action==='reply'){
    if(!entry.mayReply) reject(409,'REPLY_BLOCKED','该评论暂不可回复或已有回复');
    if(!entry.draft.trim())reject(409,'EMPTY_REPLY','请先填写回复');
    if(notify && !entry.mayNotify)reject(409,'MAIL_UNAVAILABLE','目前无法发送通知，请重新核对');
  } else if(action==='notify'){
    if(!entry.delivery?.canRetry || !notify)reject(409,'MAIL_UNAVAILABLE','目前不可重试通知');
  } else {
    if(notify)invalid();
    if(action==='approve' && entry.status!=='pending')stale();
    if((action==='trash' || action==='spam') && !active)stale();
    if(action==='restore' && active)stale();
  }
  return {site:actor.site,kind:entry.kind,id:entry.id,version:entry.version,action,notify};
}

export async function previewComment(actor:Actor,target:CommentTarget,expected:string,input:DecisionInput):Promise<ReviewDecision>{
  needDevice(actor);
  return authorized(actor,async tx=>{
    const item=await checked(tx,actor,target,expected);
    const prompt=await issueConfirmation(tx,actor,subject(target),intent(actor,item,input));
    return {...input,...prompt,site:actor.site,target:item};
  });
}

export async function commitComment(actor:Actor,target:CommentTarget,expected:string,key:string,input:ConfirmDecision){
  needDevice(actor);
  return commitOnce(actor,key,{target,expected,input},async tx=>{
    const current=await checked(tx,actor,target,expected);
    const {action,notify,confirmation}=input;
    await takeConfirmation(tx,actor,subject(target),intent(actor,current,input),confirmation);
    const ref={kind:target.kind,commentId:target.id};
    if(action==='notify'){
      const noticeId=current.delivery!.id;
      const replyId=await retryNotice(tx,actor,target,noticeId);
      return {action:'notify',...ref,noticeId,replyId,state:current.status};
    }
    const state=decisionState[action];
    const post=target.kind==='post';
    const at=nowUnix();
    if(current.status!==state){
      const changed=post?
        await tx.unsafe(`update ${table('comments')} set status=$2,updated_at=$3 where id=$1 and status=$4`,
          [target.id,state,at,current.status]):
        await tx.unsafe(`update ${table('moment_comments')} set status=$2 where id=$1 and status=$3`,
          [target.id,state,current.status]);
      if(changed.count!==1)stale();
    }
    let replyId:number|undefined;
    if(action==='reply'){
      replyId=await insertAuthorReply(tx,{
        kind:target.kind,parentId:target.id,sourceId:current.sourceId,parentName:current.name,
        userId:actor.ownerId,name:actor.name,email:actor.email,text:current.draft.trim(),at,
      });
    }
    if(post)await recountPosts(tx,[current.sourceId]);
    // An approval by itself must not discard a reply still being written.
    await updateWork(tx,actor,target,{deferred:false,content:replyId?'':current.draft},replyId);
    const noticeId=replyId && notify ? await queueNotice(tx,actor,target,replyId) : undefined;
    return {action:replyId?'reply':'moderate',...ref,state,replyId,noticeId};
  });
}
