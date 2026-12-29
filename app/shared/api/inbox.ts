import { z } from 'zod';
import { authorId, documentKind } from './author';

const clock=z.int().nonnegative();
const count=z.int().nonnegative();
export const commentStatus=z.enum(['pending','approved','spam','trash']);
export const commentBucket=z.enum(['pending','deferred','draft','approved','spam','trash','notifications']);
export const commentQuery=z.strictObject({
  bucket:commentBucket.default('pending'),kind:documentKind.optional(),
  page:z.coerce.number().int().min(1).max(10000).default(1),
});
export const commentTarget=z.strictObject({
  kind:documentKind,id:z.coerce.number().int().min(1).max(2147483647),
});
export const noticeStatus=z.enum(['queued','sending','sent','skipped','failed','uncertain']);
export const replyNotice=z.strictObject({
  id:authorId,status:noticeStatus,updatedAt:clock,canRetry:z.boolean(),
});
export const commentSummary=z.strictObject({
  kind:documentKind,id:z.int().positive(),sourceId:z.int(),title:z.string(),url:z.string(),
  name:z.string(),excerpt:z.string(),createdAt:clock,status:commentStatus,
  deferred:z.boolean(),hasDraft:z.boolean(),private:z.boolean(),notice:noticeStatus.nullable(),
});
export const inboxPage=z.strictObject({items:z.array(commentSummary),more:z.boolean()});
export const commentDetail=commentSummary.extend({
  content:z.string(),draft:z.string(),version:z.string().length(64),answered:z.boolean(),
  mayReply:z.boolean(),mayNotify:z.boolean(),delivery:replyNotice.nullable(),
});
export const replyDraft=z.strictObject({
  content:z.string().max(20_000).regex(/^[^\u0000]*$/u),deferred:z.boolean(),
});
export const decision=z.enum(['approve','reply','trash','spam','restore','notify']);
export const decisionInput=z.strictObject({action:decision,notify:z.boolean()});
export const reviewDecision=decisionInput.extend({
  target:commentDetail,confirmation:authorId,site:z.string(),expiresAt:clock,
});
export const confirmDecision=decisionInput.extend({confirmation:authorId});
export const authorOverview=z.strictObject({
  zone:z.string(),asOf:clock,mediaBytes:count,mediaLimit:count,posts:count,moments:count,drafts:count,pending:count,deferred:count,
  replies:count,notifications:count,days:z.array(z.strictObject({
    date:z.string(),visits:count.nullable(),
  })).length(7),
});
export type InboxQuery=z.input<typeof commentQuery>;
export type CommentBucket=z.infer<typeof commentBucket>;
export type CommentSummary=z.infer<typeof commentSummary>;
export type CommentDetail=z.infer<typeof commentDetail>;
export type CommentTarget=z.infer<typeof commentTarget>;
export type ReplyDraft=z.infer<typeof replyDraft>;
export type NoticeStatus=z.infer<typeof noticeStatus>;
export type Decision=z.infer<typeof decision>;
export type DecisionInput=z.infer<typeof decisionInput>;
export type ReviewDecision=z.infer<typeof reviewDecision>;
export type ConfirmDecision=z.infer<typeof confirmDecision>;
export type AuthorOverview=z.infer<typeof authorOverview>;
export type InboxPage=z.infer<typeof inboxPage>;
export const refFor=(target:CommentTarget)=>target.kind+'/'+target.id;
export const commentTag=(version:string)=>'"comment.'+version+'"';
export const decisionLabel=(action:Decision,status:CommentDetail['status'])=>{
  if(action==='reply')return status==='pending'?'通过并回复':'发送回复';
  return ({approve:'仅通过',trash:'移至回收站',spam:'标记垃圾',restore:'退回待审',notify:'重试通知'})[action];
};
