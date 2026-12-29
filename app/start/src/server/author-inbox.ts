import { commentTag, confirmDecision, decisionInput, replyDraft } from '../../../shared/api/inbox';
import { precondition } from '../backend/author/documents';
import { operationKey } from '../backend/author/operations';
import { inbox, readComment, targetOf } from '../backend/author/inbox-query';
import { commitComment, previewComment, saveReply } from '../backend/author/inbox';
import { drainNotices } from '../backend/author/notifications';
import { overview } from '../backend/author/overview';
import { body, committed, withAuthor } from './author';
import { apiOk } from './http';

export const siteOverview=(request:Request)=>withAuthor(request,async actor=>apiOk(await overview(actor)));
export const commentsForAuthor=(request:Request)=>withAuthor(request,async actor=>
  apiOk(await inbox(actor,new URL(request.url).searchParams)));
export const commentForAuthor=(request:Request,kind:string,id:string)=>withAuthor(request,async actor=>{
  const data=await readComment(actor,targetOf(kind,id));
  const reply=apiOk(data);
  reply.headers.set('etag',commentTag(data.version));
  return reply;
});
export const saveCommentTask=(request:Request,kind:string,id:string)=>withAuthor(request,async actor=>{
  const result=await saveReply(actor,targetOf(kind,id),precondition(request,false),operationKey(request),
    await body(request,replyDraft,100_000));
  const response=committed(result);
  if(result.receipt.version)response.headers.set('etag',commentTag(result.receipt.version));
  return response;
});
export const previewCommentDecision=(request:Request,kind:string,id:string)=>withAuthor(request,async actor=>
  apiOk(await previewComment(actor,targetOf(kind,id),precondition(request,false),await body(request,decisionInput))));
export const commitCommentDecision=(request:Request,kind:string,id:string)=>withAuthor(request,async actor=>{
  const result=await commitComment(actor,targetOf(kind,id),precondition(request,false),operationKey(request),
    await body(request,confirmDecision));
  if(result.receipt.noticeId && !result.replay)void drainNotices();
  return committed(result);
});
