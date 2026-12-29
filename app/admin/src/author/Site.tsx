import { useState, type FormEvent } from 'react';
import { ChevronRight, Image, Laptop, LogOut, Monitor, Moon, Smartphone, Sun } from 'lucide-react';
import type { Device } from '../../../shared/api/author';
import { messageOf } from './client';
import { Heading, Loader, Problem, Sheet, timeAgo, useRead, useWorkspace } from './common';
import { MediaGrid } from './Media';

export type Theme='light'|'dark'|'system';
const modes=[['system','跟随系统',Monitor],['light','浅色',Sun],['dark','深色',Moon]] as const;

function Revoke({device,close}:{device:Device;close:()=>void}){
  const {api,online,invalidate}=useWorkspace();
  const [name,set]=useState('');
  const [busy,wait]=useState(false);
  const [error,note]=useState('');
  const submit=async(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();
    if(busy || name!==device.label)return;
    const input=new FormData(e.currentTarget);
    wait(true);
    note('');
    try {
      await api.revoke(device.id,{
        label:name,password:String(input.get('password')),code:String(input.get('code')||'') || undefined,
      });
      invalidate();
      close();
    } catch(err) {note(messageOf(err));}
    finally{wait(false);}
  };
  return <Sheet title="结束设备登录" close={close} locked={busy}>
    <h3>{device.label}</h3>
    <p className="help">{device.platform} · 最近使用于 {timeAgo(device.lastSeen,true)}</p>
    <p>这台设备将无法继续访问站点。已经保存在设备上的副本仍可能存在。</p>
    <form onSubmit={submit} className="fields">
      <label>输入设备名称核对<input autoComplete="off" required value={name} onChange={e=>set(e.target.value)} maxLength={60}/></label>
      <label>账号密码<input type="password" autoComplete="current-password" required name="password"/></label>
      <label>动态验证码<input name="code" autoComplete="one-time-code" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" placeholder="启用两步验证时填写"/></label>
      {error && <Problem text={error}/>}
      <button disabled={busy || !online || name!==device.label} type="submit" className="primary destructive">确认结束登录</button>
    </form>
  </Sheet>;
}

function Devices(){
  const {api,online,refresh}=useWorkspace();
  const {loading,data,error,reload}=useRead(()=>api.devices(),[refresh,online].join('/'),true);
  const [device,choose]=useState<Device|null>(null);
  return <>
    <Heading title="登录设备"><button className="plain" onClick={reload} disabled={!online || loading}>刷新</button></Heading>
    {loading && !data && <Loader/>}
    {error && <Problem text={error} retry={reload}/>}
    <ul className="rows devices">
      {data?.map(item=><li key={item.id}>
        <div className="row">
          {item.platform==='ios'||item.platform==='android'?<Smartphone size={19}/>:<Laptop size={19}/>}
          <div className="row-text">
            <strong>{item.label}</strong>
            <small>{item.platform} · {item.current?'当前设备':timeAgo(item.lastSeen)+'使用'}</small>
            <small>登录于 {timeAgo(item.issuedAt,true)}</small>
          </div>
          {!item.current && <button className="plain danger" disabled={!online} aria-label={`撤销 ${item.label} 的登录`} onClick={()=>choose(item)}>撤销</button>}
        </div>
      </li>)}
    </ul>
    {device && <Revoke device={device} close={()=>choose(null)}/>}
  </>;
}

export function Site({theme,change,logout,unsaved,replies,children}:{
  theme:Theme;change:(mode:Theme)=>void;logout:()=>Promise<void>;unsaved:number;replies:number;children:React.ReactNode;
}){
  const {session,online,archive}=useWorkspace();
  // The app opens this page to manage sessions. Render the target first so
  // delayed overview data cannot move it back below the viewport.
  const [devicesFirst]=useState(()=>location.hash==='#devices');
  const [panel,show]=useState<'media'|'signout'|null>(null);
  const [busy,wait]=useState(false);
  const [error,note]=useState('');
  return <>
    <h1>站点</h1>
    <p className="muted">{session.name} · {new URL(session.site).host}</p>
    {devicesFirst && <Devices/>}
    {children}
    <button className="menu-row" onClick={()=>show('media')}><Image size={20}/>媒体库<span className="push"/><ChevronRight size={18}/></button>
    <Heading title="作者端外观"/>
    <div className="options" role="group" aria-label="外观">
      {modes.map(([mode,name,Icon])=><button className="choice" key={mode} aria-pressed={theme===mode} onClick={()=>change(mode)}><Icon size={17}/>{name}</button>)}
    </div>
    {!devicesFirst && <Devices/>}
    <p className="help">当前会话将于 {timeAgo(session.expiresAt,true)} 到期</p>
    <button className="plain danger" disabled={!online} onClick={()=>show('signout')}><LogOut size={17}/>退出登录</button>
    {panel==='media' && <Sheet title="媒体库" close={()=>show(null)}><MediaGrid/></Sheet>}
    {panel==='signout' && <Sheet title="退出当前设备" close={()=>show(null)} locked={busy} footer={<>
      <button className="action" disabled={busy} onClick={()=>show(null)}>取消</button>
      <button className="primary destructive" disabled={busy || !online} onClick={async()=>{
        wait(true);
        try {await logout();}
        catch(e){note(messageOf(e));wait(false);}
      }}>确认退出</button>
    </>}>
      <p>将清理本机已同步的稿件。其他设备继续保持登录。</p>
      {!!replies && <Problem text={'还有 '+replies+' 项回复待核对。'+(archive.available?'请用同一账号重新登录后继续。':'退出前请先复制文字或同步。')}/>}
      {!!unsaved && <Problem text={'还有 '+unsaved+' 份稿件待处理。'+(archive.available?'请用同一账号重新登录后继续。':'本机保存不可用，请先导出或同步。')}/>}
      {error && <Problem text={error}/>}
    </Sheet>}
  </>;
}
