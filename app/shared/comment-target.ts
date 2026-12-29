import type { CommentDetail, CommentTarget, Decision } from './api/inbox';

export const refFor=(target:CommentTarget)=>target.kind+'/'+target.id;
export const commentTag=(version:string)=>'"comment.'+version+'"';
export const decisionLabel=(action:Decision,status:CommentDetail['status'])=>{
  if(action==='reply')return status==='pending'?'通过并回复':'发送回复';
  return ({approve:'仅通过',trash:'移至回收站',spam:'标记垃圾',restore:'退回待审',notify:'重试通知'})[action];
};
