import { useEffect, useRef, useState } from 'react';
import { Check, Clock3 } from 'lucide-react';
import { decisionLabel } from '../../../shared/comment-target';
import type { CommentDetail, CommentSummary, CommentTarget,
  Decision, NoticeStatus } from '../../../shared/api/inbox';
import { AuthorFailure, messageOf } from './client';
import { Original, Problem, Sheet, timeAgo, useWorkspace } from './common';
import { ReplyPad, type LocalReply } from './replies';

const status={pending:'待审',approved:'已通过',spam:'垃圾',trash:'已移至回收站'};
export const sourceName=(item:CommentTarget)=>item.kind==='post'?'文章':'说说';
export const statusName=(item:CommentSummary)=>[status[item.status],item.deferred?'已搁置':'',item.private?'私密':''].filter(Boolean).join(' · ');
export const noticeLabels:Record<NoticeStatus,string>={
  queued:'通知排队中',sending:'正在通知',sent:'通知已交给邮件服务',skipped:'已取消通知',failed:'通知失败',uncertain:'邮件结果待核实',
};

function Source({item}:{item:CommentDetail}){
  return <section className="comment-source">
    <p className="eyebrow">{sourceName(item)} · {statusName(item)}</p>
    <div className="actions"><strong>{item.title || '无标题'}</strong><Original url={item.url}/></div>
    <h3>{item.name} <small>{timeAgo(item.createdAt,true)}</small></h3>
    <p className="preserve">{item.content}</p>
  </section>;
}
function Delivery({item}:{item:CommentDetail}){
  if(!item.delivery)return null;
  const {status:state,updatedAt}=item.delivery;
  return <div className="progress-line" role="status">
    <strong>{noticeLabels[state]}</strong>
    <small>{timeAgo(updatedAt,true)}</small>
    {state==='uncertain' && <p>请核对邮件服务记录。为免重复，已暂停发送。</p>}
    {state==='failed' && <p>回复已保存。{item.delivery.canRetry?'可以单独重试通知。':'请在后台检查邮件服务。'}</p>}
  </div>;
}
type Props={item:CommentDetail;local:LocalReply|undefined;update:(value:LocalReply|null)=>void;close:()=>void};
export function CommentEditor({item:initial,local,update,close}:Props){
  const {api,archive,online,session}=useWorkspace();
  const [pad]=useState(()=>new ReplyPad(api,archive,initial,local,update));
  const [notify,choose]=useState(false);
  const [busy,wait]=useState(false);
  const [info,say]=useState('');
  const [error,note]=useState('');
  const [localError,warn]=useState('');
  const [,render]=useState(0);
  const blocked=useRef(false);
  const refresh=()=>render(n=>n+1);
  const {item,review,receipt,waiting}=pad;
  const inactive=busy || !online;
  const run=async(task:()=>Promise<void>,message='')=>{
    if(blocked.current)return;
    blocked.current=true;
    wait(true);
    note('');
    say('');
    try{
      await task();
      if(!pad.dirty)warn('');
      say(message);
    }catch(e){
      note(messageOf(e));
      if(e instanceof AuthorFailure && (e.status===412 || e.status===409) && !pad.waiting){
        try{await pad.refresh();choose(false);}catch(error){note(messageOf(error));}
      }
    }finally{wait(false);blocked.current=false;refresh();}
  };
  const reviewAction=(action:Decision)=>run(()=>pad.preview(action,notify));
  const checkReceipt=()=>run(async()=>{
    await pad.check();
    if(pad.receipt)await pad.refresh();
    else say('确认已失效，暂未查到回执。请核对当前评论。');
  });
  const current=receipt?.noticeId && receipt.noticeId===item.delivery?.id ? item.notice:null;
  useEffect(()=>{
    if(!online || (current!=='queued' && current!=='sending'))return;
    let active=true;
    let delay=1200;
    let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      if(!active)return;
      if(!document.hidden && !blocked.current) {
        try{await pad.refresh();if(active)render(n=>n+1);}
        catch{return;}
      }
      delay*=2;
      if(active && delay<=15000)timer=setTimeout(poll,delay);
    }
    timer=setTimeout(poll,delay);
    return ()=>{active=false;clearTimeout(timer);};
  },[current,online,pad]);
  const problem=<>
    {info && <p className="success" role="status"><Check size={18}/>{info}</p>}
    {error && <Problem text={error}/>}
    {localError && <Problem text={localError}/>}
  </>;
  if(review){
    const {action,site,target}=review;
    const label=decisionLabel(action,target.status);
    const cancel=()=>{pad.cancel();refresh();};
    return <Sheet key="confirm" title={label} close={cancel} locked={busy} footer={<>
      <button className="plain" onClick={cancel} disabled={busy}>取消</button>
      <button className={action==='spam' || action==='trash'?'primary destructive':'primary'} disabled={inactive || site!==session.site}
        onClick={()=>run(async()=>{await pad.confirm();await pad.refresh();})}>确认{label}</button>
    </>}>
      <p className="muted">{site}</p>
      <Source item={target}/>
      {action==='reply'?<>
        <h3>将公开的回复</h3>
        <p className="preserve">{target.kind==='moment'?'@'+target.name+' ':''}{target.draft.trim()}</p>
        <p className="help">{review.notify?'同时申请邮件通知，实际结果单独显示。':'不发送邮件通知。'}</p>
      </>:action==='notify'?<p>仅重试邮件通知，保留原来的回复。</p>:
        <p>只更改审核状态。{target.hasDraft?'草稿会保留。':''}{target.private?'私密标记不会改变。':''}</p>}
      {!online && <p role="status">离线中，恢复连接后请重新核对。</p>}
      {site!==session.site && <Problem text="站点已更改，请返回重新读取。"/>}
      {problem}
    </Sheet>;
  }
  if(receipt){
    const saved=receipt.action==='reply'?'回复已保存':receipt.action==='notify'?'已重新申请通知':'审核已完成';
    return <Sheet key="done" title={saved} close={close} locked={busy} footer={
      <button className="primary" onClick={close} disabled={busy}>完成</button>
    }>
      <div className="success"><Check size={22}/><strong>{receipt.state && status[receipt.state]}</strong></div>
      {receipt.action==='reply' && <p>回复已写入原文。{!receipt.noticeId && '未申请邮件通知。'}</p>}
      {receipt.action==='notify' && <p>原回复保持不变。</p>}
      {receipt.noticeId && <>
        {item.delivery?<Delivery item={item}/>:<p>已登记通知，等待更新。</p>}
        <button className="plain" disabled={inactive} onClick={()=>run(()=>pad.refresh())}>刷新进度</button>
        {item.delivery?.canRetry && <p className="help">可在「评论」的「通知进度」中单独重试通知。</p>}
      </>}
      {problem}
      <Original url={item.url}/>
    </Sheet>;
  }
  if(waiting)return <Sheet key="waiting" title={busy?'正在核对…':'结果待核实'} close={close} locked={busy} footer={
    <button className="primary" disabled={inactive} onClick={checkReceipt}>查询回执</button>
  }>
    <Source item={item}/>
    {!busy && <p>尚未确认提交结果。可在「评论」的「本机待核对」中继续，不会自动发送。</p>}
    {waiting.action==='reply' && <p className="preserve">{pad.text}</p>}
    {problem}
  </Sheet>;
  const active=item.status==='pending' || item.status==='approved';
  const pending=item.status==='pending';
  const change=(text:string)=>{
    say('');
    void pad.edit(text).then(()=>warn('')).catch(e=>warn(messageOf(e)));
    refresh();
  };
  return <Sheet key="edit" title="处理评论" close={close} locked={busy}>
    <Source item={item}/>
    <Delivery item={item}/>
    {item.answered && <p className="help">已有作者回复。</p>}
    {item.private && <p className="help">这是一条私密评论。这里不提供公开回复。</p>}
    {pad.changed?<section>
      <h3>评论有了新版本</h3>
      <p>本机的回复仍然保留。请核对原评论和草稿。</p>
      <label>本机回复<textarea readOnly value={pad.text} onFocus={e=>e.currentTarget.select()}/></label>
      <h3>站点上的回复草稿</h3>
      <p className="preserve">{item.draft || '无草稿'}</p>
      <div className="actions">
        {item.mayReply && <button className="action" disabled={busy} onClick={()=>run(()=>pad.reconcile('local'))}>继续编辑本机回复</button>}
        <button className="plain" disabled={busy} onClick={()=>run(()=>pad.reconcile('server'))}>放弃本机副本</button>
      </div>
    </section>:<>
      {item.mayReply?<section className="reply-field">
        <label>你的回复
          <textarea maxLength={item.kind==='post'?20_000:1000} value={pad.text} readOnly={busy}
            onChange={e=>change(e.target.value)} placeholder="写下回复，预览后再发送"/>
        </label>
        <small>{pad.dirty?(archive.available && !localError?'尚未同步':'尚未保存'):item.hasDraft?'草稿已同步':'仅确认后才会公开'}</small>
        {item.mayNotify && <label className="mail-option"><input type="checkbox" checked={notify}
          disabled={busy} onChange={e=>choose(e.target.checked)}/>回复时申请邮件通知</label>}
        <div className="actions">
          <button className="action" disabled={inactive || !pad.dirty} onClick={()=>run(()=>pad.save(),pad.text?'回复草稿已同步':'已清空回复草稿')}>暂存回复</button>
          <button className="primary" disabled={inactive || !pad.text.trim()} onClick={()=>reviewAction('reply')}>
            {pending?'通过并回复':'预览回复'}
          </button>
        </div>
      </section>:item.draft && <details className="comparison"><summary>保留的草稿</summary><pre>{item.draft}</pre></details>}
      {item.delivery?.canRetry && <button className="action" disabled={inactive} onClick={()=>reviewAction('notify')}>重试通知</button>}
      <h3>审核操作</h3>
      <div className="actions">
        {pending && <>
          <button className="action" disabled={inactive} onClick={()=>reviewAction('approve')}>仅通过</button>
          <button className="plain" disabled={inactive} onClick={()=>run(()=>pad.save(!item.deferred),item.deferred?'已取消搁置':'已搁置，仍保留待审状态')}>
            <Clock3 size={17}/>{item.deferred?'取消搁置':'稍后处理'}
          </button>
        </>}
        {active?<>{(['spam','trash'] as const).map(action=><button key={action} className="plain danger" disabled={inactive}
          onClick={()=>reviewAction(action)}>{decisionLabel(action,item.status)}</button>)}</>:
          <button className="action" disabled={inactive} onClick={()=>reviewAction('restore')}>退回待审</button>}
      </div>
    </>}
    {!online && <p role="status">离线中，联网后可以继续审核和同步。</p>}
    {problem}
    {error && <button className="plain" disabled={inactive} onClick={()=>run(()=>pad.refresh())}>更新评论状态</button>}
  </Sheet>;
}
