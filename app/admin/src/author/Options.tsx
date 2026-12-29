import { useState, useSyncExternalStore } from 'react';
import { Check, Copy as CopyIcon, Download, X } from 'lucide-react';
import type { AuthorDraft } from '../../../shared/api/author';
import { Loader, Original, Problem, Sheet, timeAgo, useRead, useWorkspace } from './common';
import { exportDraft, heading, type Copy, type Writer } from './drafts';
import { changedLines } from './editing';
import { messageOf } from './client';

export function ExportActions({copy}:{copy:Copy}){
  const [feedback,say]=useState('');
  const [raw,show]=useState(false);
  async function duplicate(){
    try{
      await navigator.clipboard.writeText(exportDraft(copy));
      say('已复制到剪贴板');
    } catch {show(true);say('请选择下方内容复制');}
  }
  function download(){
    const a=document.createElement('a');
    const blob=new Blob([exportDraft(copy)],{type:'text/markdown;charset=utf-8'});
    a.href=URL.createObjectURL(blob);
    a.download=heading(copy).slice(0,64).replace(/[\\/:*?"<>|\p{Cc}]/gu,'_')+'.md';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  }
  return <>
    <div className="actions">
      <button className="plain" onClick={()=>void duplicate()}><CopyIcon size={17}/>复制全文</button>
      <button className="plain" onClick={download}><Download size={17}/>导出 Markdown</button>
    </div>
    {feedback && <p className="help" role="status">{feedback}</p>}
    {raw && <textarea aria-label="草稿原文" readOnly value={exportDraft(copy)} onFocus={e=>e.target.select()}/>}
  </>;
}

function Metadata({writer}:{writer:Writer}){
  const {api,online}=useWorkspace();
  const {draft}=writer.copy;
  const [input,set]=useState('');
  const [warning,warn]=useState('');
  const {data,loading,error,reload}=useRead(()=>api.categories(),String(online));
  const {categoryIds,tags}=draft;
  const toggle=(id:number)=>{
    writer.edit({categoryIds:categoryIds.includes(id)?categoryIds.filter(v=>v!==id):[...categoryIds,id]});
  };
  const add=()=>{
    const additions=input.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean);
    const next=Array.from(new Set([...tags,...additions]));
    if(next.length>32 || next.some(tag=>tag.length>100 || /\p{Cc}/u.test(tag))){
      warn('最多 32 个标签，每个不超过 100 字且不含控制字符。');
      return;
    }
    if (next.length!==tags.length) writer.edit({tags:next});
    warn('');
    set('');
  };
  return <>
    <h3>分类</h3>
    {error && <Problem text={error} retry={reload}/>}
    {loading && <Loader/>}
    {data && !data.length && <p className="help">站点暂未设置分类。</p>}
    <div className="options">
      {data?.map(({id,name})=><button type="button" className="choice" key={id}
        aria-pressed={categoryIds.includes(id)} disabled={categoryIds.length>=32 && !categoryIds.includes(id)}
        onClick={()=>toggle(id)}>
        {categoryIds.includes(id) && <Check size={15}/>}{name}
      </button>)}
      {data && categoryIds.filter(id=>!data.some(c=>c.id===id)).map(id=>
        <button key={id} className="choice danger" onClick={()=>toggle(id)}>失效分类 {id}<X size={16}/></button>)}
    </div>
    <h3>标签</h3>
    <div className="options">
      {tags.map((tag,i)=><button className="choice" aria-label={'移除标签 '+tag} key={i}
        onClick={()=>writer.edit({tags:tags.filter((_,j)=>j!==i)})}>{tag}<X size={14}/></button>)}
    </div>
    <div className="inline">
      <input aria-label="新标签" placeholder="多个标签用逗号分开" value={input} onChange={e=>set(e.target.value)}
        onKeyDown={e=>{
          if(e.key==='Enter' && !e.nativeEvent.isComposing && e.keyCode!==229){e.preventDefault();add();}
        }}/>
      <button type="button" className="action" onClick={add} disabled={!input.trim()}>添加</button>
    </div>
    {warning && <Problem text={warning}/>}
  </>;
}

export function Options({writer,close,fork}:{writer:Writer;close:()=>void;fork:()=>Promise<void>}){
  const {copy}=useSyncExternalStore(writer.subscribe,writer.snapshot);
  const [busy,wait]=useState(false);
  const [error,note]=useState('');
  const post=copy.kind==='post';
  return <Sheet title={post?'文章设置':'说说设置'} close={close} locked={busy} footer={<button className="primary" onClick={close} disabled={busy}>完成</button>}>
    <p className="muted">{copy.revision?'第 '+copy.revision+' 版':'新草稿'} · {Array.from(copy.draft.content).length.toLocaleString()} 字符</p>
    {copy.url && <Original url={copy.url}/>}
    {post && <Metadata writer={writer}/>}
    <h3>保留一份</h3>
    <ExportActions copy={copy}/>
    <button className="plain" disabled={busy} onClick={async()=>{
      wait(true);
      try{await fork();}
      catch(e){note(messageOf(e));wait(false);}
    }}>另存为新草稿</button>
    {error && <Problem text={error}/>}
  </Sheet>;
}

function ComparedDraft({label,draft,when}:{label:string;draft:AuthorDraft;when:number}){
  return <details className="comparison" open>
    <summary>{label}<small>{timeAgo(when,true)}</small></summary>
    {draft.title && <strong>{draft.title}</strong>}
    <pre>{draft.content}</pre>
    <small>{draft.images.length} 张图{draft.tags.length?' · '+draft.tags.join('、'):''}</small>
  </details>;
}
export function Compare({writer,close,fork}:{writer:Writer;close:()=>void;fork:()=>Promise<void>}){
  const {online}=useWorkspace();
  const {copy,conflict}=useSyncExternalStore(writer.subscribe,writer.snapshot);
  const [busy,wait]=useState(false);
  const [error,note]=useState('');
  const [replace,arm]=useState(false);
  const latest=conflict?.conflict?conflict.source?.draft:conflict?.draft;
  const diff=latest && changedLines(copy.draft.content,latest.content);
  const task=async (work:()=>Promise<void>)=>{
    wait(true);
    try{await work();close();}
    catch(e){note(messageOf(e));arm(false);}
    finally{wait(false);}
  };
  return <Sheet title="对照版本" close={close} locked={busy} footer={<>
    <button className="plain" disabled={busy} onClick={close}>稍后处理</button>
    <button className="primary" disabled={busy} onClick={()=>void task(fork)}>另存为新草稿</button>
  </>}>
    <p className="help">已暂停同步。另存会保留本机文字和选图，生成独立草稿。</p>
    {diff && <section className="first-change">
      <h3>正文从第 {diff.line.toLocaleString()} 行开始不同</h3>
      <p><small>本机</small>{diff.mine}</p>
      <p><small>{conflict?.conflict?'原文':'站点'}</small>{diff.theirs}</p>
    </section>}
    <ComparedDraft label="本机修改" draft={copy.draft} when={Math.floor(copy.touched/1000)}/>
    {conflict && <>
      {conflict.revision!==copy.revision && <ComparedDraft label={'站点工作副本 · 第 '+conflict.revision+' 版'}
        draft={conflict.draft} when={conflict.updatedAt}/>}
      {conflict.conflict && conflict.source?.draft && <ComparedDraft label="原文的最新版本"
        draft={conflict.source.draft} when={conflict.source.updatedAt}/>}
      {conflict.conflict && !conflict.source?.draft ?
        <p className="help">原文已移除或权限发生变化。请在完整后台核对。</p>:
        <>
          {replace && <Problem text={'此操作会放弃当前修改'+(conflict.conflict?'，并用原文重置工作副本。':'。')}/>}
          <button className="action danger" disabled={!online || busy} onClick={()=>replace?void task(()=>writer.useServer()):arm(true)}>
            {replace?'确认放弃修改':conflict.conflict?'使用最新原文':'使用站点工作副本'}
          </button>
        </>}
    </>}
    {!conflict && <p className="help">暂时读取不到站点版本，可在联网后重新打开这份稿件。</p>}
    {error && <Problem text={error}/>}
    <ExportActions copy={copy}/>
  </Sheet>;
}
