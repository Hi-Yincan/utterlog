import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Feather, RotateCw, X } from 'lucide-react';
import type { AuthorSession } from '../../../shared/api/author';
import type { AuthorClient } from './client';
import type { Archive } from './vault';
import { messageOf } from './client';

type Workspace = {
  session:AuthorSession;
  api:AuthorClient;
  archive:Archive;
  online:boolean;
  refresh:number;
  invalidate:()=>void;
};
export const WorkspaceContext=createContext<Workspace|null>(null);
export function useWorkspace(){
  const value=useContext(WorkspaceContext);
  if(!value) throw new Error('Missing author workspace');
  return value;
}

export function useRead<T>(get:()=>Promise<T>,key:string,keep=false){
  const [value,show]=useState<{data:T;key:string}|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,note]=useState('');
  const [version,retry]=useState(0);
  const call=useRef(get);
  call.current=get;
  useEffect(()=>{
    let valid=true;
    note('');
    setLoading(true);
    call.current().then(data=>{if(valid)show({data,key});})
      .catch(e=>{if(valid)note(messageOf(e));})
      .finally(()=>{if(valid)setLoading(false);});
    return ()=>{valid=false;};
  },[key,version]);
  return {data:value && (keep || value.key===key)?value.data:null,error,loading,reload:()=>retry(v=>v+1)};
}

export function useOnline(){
  const [online,set]=useState(navigator.onLine);
  useEffect(()=>{
    const update=()=>set(navigator.onLine);
    window.addEventListener('online',update);
    window.addEventListener('offline',update);
    return ()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};
  },[]);
  return online;
}

export function timeAgo(seconds:number,exact=false){
  if (!seconds) return '时间未知';
  const date=new Date(seconds*1000);
  const now=new Date();
  const same=date.toDateString()===now.toDateString();
  const hm=date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
  if(!exact && same) {
    const diff=Math.floor((now.getTime()-date.getTime())/60000);
    return diff<1?'刚刚':diff<60?diff+' 分钟前':'今天 '+hm;
  }
  const year=now.getFullYear()===date.getFullYear()?'':date.getFullYear()+' 年 ';
  return year+(date.getMonth()+1)+' 月 '+date.getDate()+' 日'+(exact?' '+hm:'');
}
export function Brand(){
  return <span className="brand"><Feather size={23} strokeWidth={1.8} aria-hidden/>Utterlog</span>;
}
export function Loader({label='正在读取…'}:{label?:string}){
  return <p className="loading" role="status"><span aria-hidden/>{label}</p>;
}
export function Problem({text,retry}:{text:string;retry?:()=>void}){
  return <div className="problem" role="alert"><span>{text}</span>
    {retry && <button className="plain" onClick={retry}><RotateCw size={16}/>重试</button>}
  </div>;
}
export function Original({url}:{url:string}){
  const {session}=useWorkspace();
  try {
    const destination=new URL(url,session.site);
    if(destination.origin===session.site && !destination.username && !destination.password) {
      return <a href={destination.href} target="_blank" rel="noopener noreferrer" className="action link-out">查看原文<ArrowUpRight size={17}/></a>;
    }
  } catch { /* Do not navigate to a malformed address. */ }
  return <small>原文地址异常</small>;
}

export function Sheet({title,children,close,locked=false,footer}:{title:string;children:ReactNode;close:()=>void;locked?:boolean;footer?:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null);
  const label=useId();
  useEffect(()=>{
    const dialog=ref.current!;
    const returnTo=document.activeElement;
    dialog.showModal();
    return ()=>{
      dialog.close();
      if (returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus({preventScroll:true});
    };
  },[]);
  return <dialog className="sheet" ref={ref} aria-labelledby={label}
    onCancel={e=>{
      // A cancelled file picker also emits cancel. Keep the photo sheet open.
      if(e.target!==e.currentTarget)return;
      e.preventDefault();
      if(!locked)close();
    }}
    onClick={e=>{
      const rect=e.currentTarget.getBoundingClientRect();
      if(!locked && e.target===e.currentTarget && (e.clientY<rect.top || e.clientY>rect.bottom ||
        e.clientX<rect.left || e.clientX>rect.right)) close();
    }}>
    <header><h2 id={label}>{title}</h2>
      <button className="icon" type="button" aria-label="关闭" disabled={locked} onClick={close}><X size={20}/></button>
    </header>
    <div className="sheet-body">{children}</div>
    {footer && <footer>{footer}</footer>}
  </dialog>;
}

export function Heading({title,children}:{title:string;children?:ReactNode}){
  return <div className="section-title"><h2>{title}</h2>{children}</div>;
}
