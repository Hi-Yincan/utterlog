import { useEffect, useState } from 'react';
import { ChevronRight, FileText, MessageSquare, RotateCw } from 'lucide-react';
import type { DocumentKind } from '../../../shared/api/author';
import { refFor } from '../../../shared/comment-target';
import type { CommentBucket, CommentSummary, CommentTarget } from '../../../shared/api/inbox';
import { Heading, Loader, Problem, Sheet, timeAgo, useRead, useWorkspace } from './common';
import { type LocalReply, replyKey } from './replies';
import { CommentEditor, noticeLabels, sourceName, statusName } from './CommentEditor';

const buckets=[
  ['pending','待审'],['deferred','已搁置'],['draft','回复草稿'],['local','本机待核对'],
  ['approved','已通过'],['spam','垃圾'],['trash','回收站'],['notifications','通知进度'],
] as const;
export type InboxView=CommentBucket|'local';
type Kind=DocumentKind|'';
type Props={
  bucket:InboxView;
  select:(value:InboxView)=>void;
  entries:Map<string,LocalReply>;
  update:(target:CommentTarget,reply:LocalReply|null)=>void;
};
function Entry({item,open,local}:{item:CommentSummary;open:()=>void;local:LocalReply|undefined}){
  const Icon=item.kind==='post'?FileText:MessageSquare;
  return <li><button className="row comment-row" onClick={open}>
    <Icon size={18} aria-hidden/>
    <span className="row-text">
      <small>{sourceName(item)} · {timeAgo(item.createdAt)} · {statusName(item)}</small>
      <strong>{item.name}</strong>
      <span className="excerpt">{item.excerpt}</span>
      <small className="one-line">{item.title || '无标题'}</small>
      {(local || item.hasDraft || item.notice) && <small className="annotation">
        {[local?.waiting?'结果待核实':local?'本机有修改':item.hasDraft?'有回复草稿':'',
          item.notice?noticeLabels[item.notice]:''].filter(Boolean).join(' · ')}
      </small>}
    </span>
    <ChevronRight size={17} aria-hidden/>
  </button></li>;
}
function Recovery({local,discard}:{local:LocalReply;discard:()=>void}){
  const [armed,ask]=useState(false);
  return <>
    <h3>{sourceName(local)} · #{local.id}</h3>
    {local.waiting && <p>上次提交结果待核实。请先联网查询回执，避免再次发送。</p>}
    <label>本机回复副本<textarea readOnly value={local.text} onFocus={e=>e.currentTarget.select()}/></label>
    {armed?<><p>只移除本机副本，已提交的操作不会撤回。</p><div className="actions">
      <button className="plain" onClick={()=>ask(false)}>取消</button>
      <button className="danger" onClick={discard}>确认移除</button>
    </div></>:<button className="plain danger" onClick={()=>ask(true)}>移除本机副本</button>}
  </>;
}
function Detail({target,local,update,close}:{target:CommentTarget;local:LocalReply|undefined;update:Props['update'];close:()=>void}){
  const {api,online,archive}=useWorkspace();
  const {data,error,reload,loading}=useRead(()=>api.comment(target),refFor(target));
  const [message,note]=useState('');
  if(data)return <CommentEditor item={data} local={local} update={value=>update(target,value)} close={close}/>;
  return <Sheet title="查看评论" close={close}>
    {loading && <Loader/>}
    {error && <Problem text={error} {...(online?{retry:reload}:{})}/>}
    {message && <Problem text={message}/>}
    {local && !loading && <Recovery local={local} discard={async()=>{
      try{await archive.remove(replyKey(target));update(target,null);close();}
      catch{note('无法移除本机副本，请稍后重试。');}
    }}/>}
  </Sheet>;
}

function ServerList({bucket,kind,entries,open}:{bucket:CommentBucket;kind:Kind;entries:Props['entries'];open:(ref:CommentTarget)=>void}){
  const {api,online,refresh}=useWorkspace();
  const [page,turn]=useState(1);
  const params=new URLSearchParams({bucket,page:String(page)});
  if(kind)params.set('kind',kind);
  const {loading,data,error,reload}=useRead(()=>api.inbox(params),[refresh,online,params].join('/'),true);
  useEffect(()=>{
    if(!loading && !error && data && !data.items.length && page>1)turn(p=>p-1);
  },[loading,error,data,page]);
  const change=(offset:number)=>{
    turn(p=>p+offset);
    document.querySelector<HTMLElement>('.desk .scroll')?.scrollTo(0,0);
  };
  return <>
    {online && error && <Problem text={error} retry={reload}/>}
    {!online && !data && <p className="empty">请联网读取评论，也可以查看本机待核对的回复。</p>}
    {loading && online && <Loader/>}
    {data && !!data.items.length && <ul className="rows">{data.items.map(row=>
      <Entry key={refFor(row)} item={row} local={entries.get(refFor(row))} open={()=>open(row)}/>
    )}</ul>}
    {data && !data.items.length && !loading && !error && <p className="empty">
      {bucket==='pending'?'没有待审评论':'这里还没有内容'}
    </p>}
    {data && (page>1 || data.more) && <div className="pager">
      <button className="plain" disabled={!!error || loading || !online || page===1} onClick={()=>change(-1)}>上一页</button>
      <small>第 {page} 页</small>
      <button className="plain" disabled={!data.more || !!error || loading || !online} onClick={()=>change(1)}>下一页</button>
    </div>}
  </>;
}
export function Inbox({bucket,select,entries,update}:Props){
  const {online,invalidate}=useWorkspace();
  const [kind,choose]=useState<Kind>('');
  const [target,open]=useState<CommentTarget|null>(null);
  const items=[...entries.values()].filter(entry=>!kind || entry.kind===kind);
  return <>
    <div className="today-head">
      <h1>评论</h1>
      <button className="plain" onClick={invalidate} disabled={!online}><RotateCw size={16}/>刷新</button>
    </div>
    <div className="inbox-filters">
      <select aria-label="评论状态" value={bucket} onChange={e=>select(e.target.value as InboxView)}>
        {buckets.map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
      <div className="filters" role="group" aria-label="按评论来源筛选">
        {([['','全部'],['post','文章'],['moment','说说']] as const).map(([key,label])=>
          <button key={key} aria-pressed={kind===key} onClick={()=>choose(key)}>{label}</button>)}
      </div>
    </div>
    {bucket==='local'?<>
      <Heading title="仅保存在本机"/>
      <p className="help">联网核对原评论后再继续。此处不会自动发送回复。</p>
      {!items.length && <p className="empty">没有待核对的本机副本</p>}
      <ul className="rows">{items.map(local=><li key={refFor(local)}>
        <button className="row" onClick={()=>open(local)}>
          <span className="row-text"><small>{sourceName(local)} · #{local.id} · {local.waiting?'结果待核实':'暂未同步'}</small>
            <strong>{local.text || '修改了回复'}</strong></span>
          <ChevronRight size={17}/>
        </button>
      </li>)}</ul>
    </>:<ServerList key={bucket+kind} bucket={bucket} kind={kind} entries={entries} open={open}/>}
    {target && <Detail key={refFor(target)} target={target} local={entries.get(refFor(target))}
      update={update} close={()=>{open(null);invalidate();}}/>}
  </>;
}
