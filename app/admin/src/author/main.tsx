import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import type { AuthorSession } from '../../../shared/api/author';
import { AuthorClient, AuthorFailure, messageOf } from './client';
import { Brand, Loader, Problem } from './common';
import type { Copy } from './drafts';
import { refFor } from '../../../shared/api/inbox';
import type { LocalReply } from './replies';
import { Desk } from './Desk';
import { Manuscripts } from './workspace';
import { memoryArchive, openArchive, ownerNamespace, type Archive } from './vault';
import type { Theme } from './Site';
import './style.css';

export type Account={api:AuthorClient;session:AuthorSession;book:Manuscripts;archive:Archive;replies:Map<string,LocalReply>};
const defaultLabel=()=>/iPhone/i.test(navigator.userAgent)?'iPhone 网页':/Android/i.test(navigator.userAgent)?'Android 网页':
  /iPad/i.test(navigator.userAgent)?'iPad 网页':'电脑网页';

function applyTheme(){
  try {
    const setting=localStorage.getItem('author-appearance');
    if(setting==='light' || setting==='dark')return setting;
  } catch { /* Appearance is optional. */ }
  return 'system';
}

function useLayout(){
  const [theme,choose]=useState<Theme>(applyTheme);
  useEffect(()=>{
    const root=document.documentElement;
    const preferred=matchMedia('(prefers-color-scheme: dark)');
    const paint=()=>{
      const value=theme==='system'?(preferred.matches?'dark':'light'):theme;
      root.dataset.theme=value;
      document.querySelector('meta[name=theme-color]')?.setAttribute('content',value==='dark'?'#181b19':'#f8f8f5');
    };
    paint();
    preferred.addEventListener('change',paint);
    return ()=>preferred.removeEventListener('change',paint);
  },[theme]);
  useEffect(()=>{
    const viewport=window.visualViewport;
    if(!viewport)return;
    const fit=()=>{
      if(viewport.scale!==1) return;
      document.documentElement.style.setProperty('--screen',viewport.height+'px');
      document.documentElement.style.setProperty('--offset',viewport.offsetTop+'px');
    };
    fit();
    viewport.addEventListener('resize',fit);
    viewport.addEventListener('scroll',fit);
    return ()=>{
      viewport.removeEventListener('resize',fit);
      viewport.removeEventListener('scroll',fit);
    };
  },[]);
  const change=(value:Theme)=>{
    choose(value);
    try{localStorage.setItem('author-appearance',value);}catch{ /* Session only. */ }
  };
  return {theme,change};
}

type SignIn=(event?:FormEvent<HTMLFormElement>)=>Promise<void>;
function Login({login,busy,note}:{login:SignIn;busy:boolean;note:string}){
  return <div className="centered">
    <section className="signin">
      <Brand/>
      <h1>作者登录</h1>
      <p className="muted"><LockKeyhole size={15}/>{location.host}</p>
      <form className="fields" onSubmit={login}>
        <label>邮箱<input type="email" required name="email" autoComplete="username" autoCapitalize="none" maxLength={320}/></label>
        <label>密码<input required type="password" name="password" maxLength={1024} autoComplete="current-password"/></label>
        <label>动态验证码<input name="code" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" autoComplete="one-time-code" placeholder="启用两步验证时填写"/></label>
        <label>设备名称<input name="device" required autoComplete="off" defaultValue={defaultLabel()} maxLength={60}/></label>
        {note && <Problem text={note}/>}
        <button type="submit" className="primary" disabled={busy}>{busy?'登录中…':'进入工作区'}<ArrowRight size={19}/></button>
      </form>
    </section>
  </div>;
}

function App(){
  const appearance=useLayout();
  const [account,show]=useState<Account|null>(null);
  const [busy,wait]=useState(true);
  const [note,say]=useState('');
  const [booting,boot]=useState(true);
  const last=useRef<Promise<void>>(Promise.resolve());
  const memory=useRef(new Map<string,Archive>());
  const channel=useRef<BroadcastChannel|null>(null);

  const login:SignIn=async event=>{
    event?.preventDefault();
    const input=event?new FormData(event.currentTarget):null;
    const api=new AuthorClient();
    wait(true);
    say('');
    try{
      const session=await api.session(input?{
        email:String(input.get('email')).trim(),password:String(input.get('password')),code:String(input.get('code')||'')||undefined,
        platform:'web',label:String(input.get('device')).trim(),
      }:undefined);
      if(input)channel.current?.postMessage('changed');
      await last.current;
      const name=ownerNamespace(session);
      let archive=memory.current.get(name)??await openArchive(session).catch(()=>memoryArchive());
      let copies:Copy[]=[];
      try {copies=await archive.list<Copy>('draft/');}
      catch {archive.close();archive=memoryArchive();}
      if(!archive.available)memory.current.set(name,archive);
      const book=new Manuscripts(api,archive,copies);
      const replies=await archive.list<LocalReply>('reply/').catch(()=>[]);
      show({api,session,book,archive,replies:new Map(replies.map(r=>[refFor(r),r]))});
    } catch(e){
      if(!(e instanceof AuthorFailure && e.code==='SESSION_EXPIRED' && !event))say(messageOf(e));
    } finally {wait(false);boot(false);}
  };
  useEffect(()=>{
    if(typeof BroadcastChannel!=='undefined')channel.current=new BroadcastChannel('utterlog-device');
    void login();
    return ()=>channel.current?.close();
  },[]);
  useEffect(()=>{
    if(!account)return;
    const {api,session,archive,book}=account;
    let active=true;
    function lock(){
      if(!active)return;
      active=false;
      last.current=book.close().finally(()=>{if(archive.available)archive.close();});
      show(null);
      say('登录状态已更改，请重新验证身份。');
    }
    api.onExpired=lock;
    async function check(){
      if(document.hidden || !active)return;
      if(Date.now()>=session.expiresAt*1000){lock();return;}
      if(!navigator.onLine)return;
      try{
        const current=await api.session();
        if(!active)return;
        if(current.deviceId!==session.deviceId || current.ownerId!==session.ownerId || current.site!==session.site){lock();return;}
        if(current.review!==session.review || current.name!==session.name)show({...account!,session:current});
      } catch(e){if(e instanceof AuthorFailure && [401,403,404].includes(e.status))lock();}
    }
    const expiration=setTimeout(lock,Math.max(0,session.expiresAt*1000-Date.now()));
    document.addEventListener('visibilitychange',check);
    window.addEventListener('pageshow',check);
    window.addEventListener('online',check);
    channel.current?.addEventListener('message',lock);
    return ()=>{
      active=false;
      delete api.onExpired;
      clearTimeout(expiration);
      document.removeEventListener('visibilitychange',check);
      window.removeEventListener('pageshow',check);
      window.removeEventListener('online',check);
      channel.current?.removeEventListener('message',lock);
    };
  },[account]);
  if(booting)return <div className="centered"><Loader label="正在核对登录状态…"/></div>;
  if(!account)return <Login login={login} note={note} busy={busy}/>;
  return <Desk {...account} {...appearance} logout={async()=>{
    await account.api.logout();
    channel.current?.postMessage('changed');
    await account.book.logout();
    memory.current.delete(ownerNamespace(account.session));
    say('');
    show(null);
  }}/>;
}

createRoot(document.getElementById('root')!).render(<App/>);
