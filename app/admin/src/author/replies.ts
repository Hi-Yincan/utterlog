import type { Receipt } from '../../../shared/api/author';
import { decisionState, refFor } from '../../../shared/comment-target';
import type { CommentDetail, CommentTarget, Decision, ReviewDecision } from '../../../shared/api/inbox';
import { AuthorFailure, newKey, type AuthorClient } from './client';
import type { Archive } from './vault';

type Source=Pick<AuthorClient,'comment'|'saveReply'|'previewComment'|'decide'|'receipt'>;
type Waiting = {
  key: string;
  action: Decision;
  expiresAt: number;
  notify?: boolean;
  noticeId?: string;
};
const noticeId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function matchesDecision(op: Waiting, result: Receipt) {
  if (!result.state || result.state !== decisionState[op.action]) return false;
  if (op.action !== 'reply' && op.action !== 'notify') {
    return result.action === 'moderate' && result.replyId === undefined && result.noticeId === undefined;
  }
  const replyId = result.replyId;
  if (result.action !== op.action || typeof replyId !== 'number' || !Number.isSafeInteger(replyId) || replyId <= 0) {
    return false;
  }
  // Previous versions kept the action but not the email selection.
  const requested = op.action === 'notify' || (op.notify ?? (result.noticeId !== undefined));
  if (!requested) return result.noticeId === undefined;
  return typeof result.noticeId === 'string' && noticeId.test(result.noticeId) &&
    (op.noticeId === undefined || op.noticeId === result.noticeId);
}

export type LocalReply=CommentTarget & {version:string;text:string;waiting?:Waiting|undefined};
export const replyKey=(target:CommentTarget)=>'reply/'+refFor(target);
const conflict=()=>new AuthorFailure(412,'VERSION_CHANGED','评论或回复草稿有了新版本，请先核对。');
const uncertain=()=>new AuthorFailure(0,'UNKNOWN','结果待核实，请查询回执。不会自动重发。');

export class ReplyPad {
  text:string;
  review:ReviewDecision|null=null;
  waiting:Waiting|undefined;
  receipt:Receipt|null=null;
  changed=false;
  private version:string;
  constructor(private api:Source,private archive:Archive,public item:CommentDetail,local:LocalReply|undefined,
    private record:(reply:LocalReply|null)=>void){
    if(local && refFor(local)!==refFor(item))throw conflict();
    this.text=local?.text??item.draft;
    this.version=local?.version??item.version;
    this.waiting=local?.waiting;
    this.compare();
  }
  private compare(){
    this.changed=this.version!==this.item.version && this.text!==this.item.draft;
    if(!this.changed)this.version=this.item.version;
  }
  get dirty(){return this.item.draft!==this.text;}
  edit(text:string){
    if(this.waiting || this.review || this.receipt || this.changed || !this.item.mayReply)throw conflict();
    this.text=text;
    return this.persist();
  }
  // Persist only our own text and a recovery key. Authorizations, visitor content,
  // private contact information and confirmation tokens never enter this record.
  private async persist(){
    const {kind,id}=this.item;
    const copy:LocalReply|null=this.dirty || this.waiting ?
      {kind,id,text:this.text,version:this.version,waiting:this.waiting}:null;
    this.record(copy);
    const name=replyKey(this.item);
    try{
      if(copy)await this.archive.write(name,copy);
      else await this.archive.remove(name);
    }catch{throw new AuthorFailure(0,'LOCAL_FAILED',this.receipt?
      '已核实提交结果，本机待查记录清理失败。下次只需查询回执。':'本机副本写入失败。请先复制回复，或同步草稿。');}
  }
  async reconcile(take:'local'|'server'){
    if(this.waiting || this.receipt || this.review)throw conflict();
    if(take==='server')this.text=this.item.draft;
    else if(!this.item.mayReply)throw conflict();
    this.version=this.item.version;
    this.changed=false;
    await this.persist();
  }
  async refresh(){
    this.review=null;
    const next=await this.api.comment(this.item);
    if(refFor(next)!==refFor(this.item))throw conflict();
    this.item=next;
    if(this.receipt){
      // Only a fresh observation of this specific notification belongs to the receipt.
      if(!this.receipt.noticeId || next.delivery?.id!==this.receipt.noticeId){
        this.item={...next,delivery:null,notice:null};
      }
      this.text=this.item.draft;
    }
    this.compare();
  }
  async save(deferred=this.item.deferred){
    if(this.changed || this.waiting || this.receipt || this.review)throw conflict();
    if(!this.dirty && this.item.deferred===deferred)return;
    const content=this.text;
    const key=newKey();
    const result=await this.api.saveReply(this.item,{content,deferred},key);
    if(result.operationKey!==key || result.action!=='draftReply' || result.commentId!==this.item.id ||
      result.kind!==this.item.kind || !result.version)throw conflict();
    this.item={...this.item,version:result.version,hasDraft:!!content,draft:content,deferred};
    this.version=result.version;
    await this.persist();
  }
  async preview(action:Decision,notify=false){
    const text=this.text;
    await this.save();
    if(this.dirty || text!==this.text)throw conflict();
    const plan=await this.api.previewComment(this.item,{action,notify:action==='notify' || (action==='reply' && notify)});
    if(refFor(plan.target)!==refFor(this.item) || plan.target.version!==this.item.version ||
      plan.action!==action || (action==='reply' && (plan.target.draft!==this.text || plan.notify!==notify)))throw conflict();
    this.review=plan;
  }
  cancel(){this.review=null;}
  private async accepted(result:Receipt){
    const op=this.waiting;
    if(!op || result.operationKey!==op.key || result.commentId!==this.item.id ||
      result.kind!==this.item.kind || !matchesDecision(op,result))throw uncertain();
    this.receipt=result;
    this.item={...this.item,notice:null,delivery:null};
    this.waiting=undefined;
    this.text=this.item.draft;
    await this.persist();
  }
  async confirm(){
    const plan=this.review;
    if(this.changed || this.waiting || this.receipt || !plan || plan.target.version!==this.item.version ||
      plan.target.draft!==this.text)throw conflict();
    this.review=null;
    const {action,notify,confirmation,expiresAt}=plan;
    const key=newKey();
    // Write the recovery key first. A failed local write cannot leave a background
    // action running. No application restart can turn this record into a new reply.
    this.waiting={key,action,expiresAt,notify,
      ...(action==='notify' && this.item.delivery ? {noticeId:this.item.delivery.id}:{})};
    try{await this.persist();}
    catch(e){this.waiting=undefined;this.record(null);throw e;}
    let result:Receipt;
    try{result=await this.api.decide(this.item,{action,notify,confirmation},key);}
    catch(e){
      if(e instanceof AuthorFailure && e.status>=400 && e.status<500 && e.status!==408){
        this.waiting=undefined;
        await this.persist();
        throw e;
      }
      throw uncertain();
    }
    await this.accepted(result);
  }
  async check(now=Date.now()){
    const op=this.waiting;
    if(!op)return;
    const state=await this.api.receipt(op.key);
    if(state.state==='committed')return this.accepted(state.receipt);
    if(now<op.expiresAt*1000)throw uncertain();
    // A new decision requires an expired authorization and a freshly read target.
    await this.refresh();
    const latest=await this.api.receipt(op.key);
    if(latest.state==='committed')return this.accepted(latest.receipt);
    this.waiting=undefined;
    await this.persist();
  }
}
