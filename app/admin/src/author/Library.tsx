import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, ChevronRight, FilePenLine, MessageSquareText, Plus, Search, X } from 'lucide-react';
import type { LibraryItem } from '../../../shared/api/author';
import { Heading, Loader, Original, Problem, timeAgo, useRead, useWorkspace } from './common';
import { dirty, hasText, localItem, mergeLibrary, type Copy } from './drafts';
import { messageOf } from './client';

export type Filter=''|'post'|'moment'|'draft'|'published';
export type Collection={local:Copy[];open:(entry:LibraryItem)=>void};
const filters:[Filter,string][]=[['','全部'],['post','文章'],['moment','说说'],['draft','草稿'],['published','已发布']];
const titleOf=(item:LibraryItem)=>item.kind==='moment'?item.excerpt.trim() || '未完成的说说':item.title.trim() || '未命名文章';
const key=(item:LibraryItem)=>item.kind+'-'+(item.documentId??item.sourceId);

function Book(){
  return <svg className="book" viewBox="0 0 160 134" fill="none" aria-hidden>
    <path d="M12 70 93 36l59 32-81 38z" fill="currentColor" opacity=".08"/>
    <path d="m23 63 74-28 42 23v15l-72 32-44-25z" stroke="#234c3e" strokeWidth="2" fill="#265542"/>
    <path d="m24 67 72-26 40 19v11l-68 30-44-24z" fill="#fffbef" stroke="#234c3e" strokeWidth="1.5"/>
    <path d="m65 94 67-29M65 97l67-30" stroke="#acbaa8"/>
    <path d="m24 63 73-29 44 23-74 33-43-24z" fill="#41705b" stroke="#234c3e" strokeWidth="2" strokeLinejoin="round"/>
    <path d="m32 60 43 26M40 58l43 25" stroke="#234c3e"/>
    <path d="m72 57 29-12 13 7-29 13z" fill="#fff5de" stroke="#234c3e"/>
    <path d="m87 51 11-4M89 55l16-6" stroke="#556a57"/>
    <path d="M94 82v16l6-6 6 2V77" fill="#de774e" stroke="#86472e" strokeLinejoin="round"/>
    <path d="M34 53C26 42 33 29 47 29M121 31c8-4 19 0 21 7M11 80 54 105" stroke="currentColor" strokeLinecap="round" opacity=".4"/>
  </svg>;
}

function Row({item,live,unsynced,open}:{item:LibraryItem;live:boolean;unsynced:boolean;open:Collection['open']}){
  const more=item.kind==='post'?item.excerpt.replace(/<[^>]*(?:>|$)/g,' ').replace(/!\[[^\]]*\]\([^)]*\)/g,' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/[#*_`>]/g,'').replace(/&nbsp;|\s+/g,' ').trim():'';
  const Icon=item.kind==='post'?FilePenLine:MessageSquareText;
  const heading=<>
    <Icon size={19} aria-hidden/>
    <span className="row-text">
      <strong>{titleOf(item)}</strong>
      {more && <span className="one-line">{more}</span>}
      <small>{item.kind==='post'?'文章':'说说'} · {timeAgo(item.updatedAt)}
        {unsynced && ' · 本机有修改'}
        {item.status==='published' && item.changed?' · 修改待发布':item.status==='draft'?' · 草稿':' · 已发布'}</small>
    </span>
  </>;
  return <li>
    {live && item.url?<div className="row">{heading}</div>:
      <button className="row" onClick={()=>open(item)}>{heading}<ChevronRight size={17} aria-hidden/></button>}
    {live && item.url && <div className="row-links">
      <Original url={item.url}/>
      <button className="plain" onClick={()=>open(item)}>{item.changed?'继续修改':'编辑副本'}</button>
    </div>}
  </li>;
}

function localRows(local:Copy[],kind:string,status:string,q:string){
  const text=q.toLowerCase().trim();
  return local.filter(c=>!dirty(c) && (!kind || c.kind===kind) &&
    (status==='draft' ? !c.url || c.working : status==='published' ? !!c.url && !c.working : true) &&
    (!text || (c.draft.title+'\n'+c.draft.content).toLowerCase().includes(text))).map(localItem);
}

export function Today({local,open,create,library,children}:Collection & {create:()=>void;library:(filter:Filter)=>void;children:ReactNode}){
  const {api,session,refresh,online}=useWorkspace();
  const time=new Date();
  const drafts=useRead(()=>api.library(new URLSearchParams({status:'draft'})),String(refresh),true);
  const published=useRead(()=>api.library(new URLSearchParams({status:'published'})),String(refresh),true);
  const recent=mergeLibrary(drafts.data?.items??localRows(local,'','draft',''),local,'','draft','')[0];
  const synced=published.data?.items??localRows(local,'','published','');
  const posts=mergeLibrary(synced,local,'','published','').slice(0,3);
  return <>
    <header className="today-head"><div><p className="eyebrow">{time.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})}</p>
      <h1>今天</h1></div>
      <span className="site-name">{new URL(session.site).host}</span>
    </header>
    {drafts.error && online && <Problem text={drafts.error} retry={drafts.reload}/>}
    {!recent && drafts.loading && online?<Loader/>:
      <button className="lead" onClick={()=>recent?open(recent):create()}>
        <div>
          <span className="eyebrow">{recent?(recent.kind==='post'?'文章草稿':'说说草稿')+' · '+timeAgo(recent.updatedAt):'还没有草稿'}</span>
          <strong>{recent?titleOf(recent):'写点什么？'}</strong>
          <span className="lead-action">{recent?<>{'继续写'}<ArrowRight size={17}/></>:<><Plus size={16}/>新建</>}</span>
        </div>
        <Book/>
      </button>}
    {children}
    <Heading title="最近发布"><button className="plain" onClick={()=>library('published')}>查看全部<ChevronRight size={16}/></button></Heading>
    {published.error && online && <Problem text={published.error} retry={published.reload}/>}
    {published.loading && !posts.length?<Loader/>:!posts.length?<p className="empty">{online?'还没有发布的内容':'这里暂无缓存'}</p>:
      <ul className="rows">{posts.map(item=><Row key={key(item)} live item={item} unsynced={false} open={open}/>)}</ul>}
  </>;
}

export function Library({local,open,filter,select}:Collection & {filter:Filter;select:(v:Filter)=>void}){
  const {api,online,refresh}=useWorkspace();
  const [value,set]=useState('');
  const [term,query]=useState('');
  const [page,to]=useState(1);
  const [source,update]=useState<{rows:LibraryItem[];more:boolean;key:string;page:number}|null>(null);
  const [error,note]=useState('');
  const [attempt,retry]=useState(0);
  const [loading,load]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const status=filter==='draft'||filter==='published'?filter:'';
  const kind=filter==='post'||filter==='moment'?filter:'';
  const lookup=JSON.stringify([filter,term]);
  const cached=source?.key===lookup ? source:null;
  useEffect(()=>{
    const delay=setTimeout(()=>{query(value.trim());to(1);},220);
    return ()=>clearTimeout(delay);
  },[value]);
  useEffect(()=>{to(1);},[filter,refresh]);
  useEffect(()=>{
    if(!online || term!==value.trim())return;
    let valid=true;
    const params=new URLSearchParams({page:String(page)});
    if(kind)params.set('kind',kind);
    if(status)params.set('status',status);
    if(term)params.set('search',term);
    load(true);note('');
    api.library(params).then(data=>{
      if(!valid)return;
      update(previous=>{
        const earlier=page>1 && previous?.key===lookup ? previous.rows:[];
        const items=new Map([...earlier,...data.items].map(row=>[key(row),row]));
        return {rows:[...items.values()],more:data.more,key:lookup,page};
      });
    }).catch(e=>{if(valid)note(messageOf(e));}).finally(()=>{if(valid)load(false);});
    return ()=>{valid=false;};
  },[api,term,value,kind,status,page,lookup,attempt,online,refresh]);
  const rows=mergeLibrary(cached?.rows??localRows(local,kind,status,term),local,kind,status,term);
  const pending=new Set(local.filter(c=>dirty(c) && hasText(c)).map(c=>c.id));
  return <>
    <h1>内容</h1>
    <div className="search">
      <Search size={19}/><input ref={input} type="search" placeholder="搜标题或正文" value={value} maxLength={100}
        aria-label="搜索标题或正文" onChange={e=>set(e.target.value)}/>
      {value && <button aria-label="清空搜索" className="icon" onClick={()=>{set('');input.current?.focus();}}><X size={17}/></button>}
    </div>
    <div className="filters" role="group" aria-label="按类型或状态筛选">
      {filters.map(([f,label])=><button key={f} aria-pressed={filter===f} onClick={()=>select(f)}>{label}</button>)}
    </div>
    {error && online && <Problem text={error} retry={()=>retry(n=>n+1)}/>}
    {rows.length>0 ? <ul className="rows">
      {rows.map(item=><Row key={key(item)} item={item} live={filter==='published'} open={open}
        unsynced={!!item.documentId && pending.has(item.documentId)}/>)}
    </ul>:(!online || !loading && !error) && <p className="empty">{!online?'没有匹配的本机内容':term?'没有找到匹配的内容':'这里还没有内容'}</p>}
    {loading && online && <Loader/>}
    {!loading && online && cached?.more && <button className="action more" onClick={()=>to(cached.page+1)}>加载更多</button>}
  </>;
}
