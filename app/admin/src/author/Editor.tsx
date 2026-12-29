import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Bold, CaseSensitive, Code, Ellipsis, Heading2, ImagePlus, Link2, Quote, Undo2 } from 'lucide-react';
import { Sheet, useWorkspace } from './common';
import { type Copy, type Writer, hasText, localPhoto, pendingPhotos, dirty } from './drafts';
import { EditHistory, formatText, type Format, type TextStep } from './editing';
import { ImagesPanel } from './Media';
import { Compare, ExportActions, Options } from './Options';
import { Pending, Preview, Published } from './Preview';
import { ReviewTool } from './ReviewTool';

const formats=[
  ['heading','小标题',Heading2],['bold','加粗',Bold],['quote','引用',Quote],['link','链接',Link2],['code','行内代码',Code],
] as const;
type Panel='settings'|'photos'|'compare'|'exit'|'format'|null;

function statusLabel(copy:Copy,saving:boolean,conflict:boolean,local:string,error:string){
  if(conflict) return '有新版';
  if(copy.publishing) return '待核实';
  if(saving) return '同步中';
  if(error && dirty(copy)) return '同步失败';
  if(!dirty(copy)) return '已同步';
  if(local==='failed') return '未保存';
  if(local==='pending') return '保存中';
  return hasText(copy) || copy.revision?'仅本机':'新草稿';
}

export function Editor({writer,exit,fork}:{writer:Writer;exit:()=>Promise<void>;fork:()=>Promise<void>}){
  const {api,session,online}=useWorkspace();
  const state=useSyncExternalStore(writer.subscribe,writer.snapshot);
  const {copy,saving,error,locked,local,published}=state;
  const {draft,position}=copy;
  const [panel,set]=useState<Panel>(null);
  const [preview,display]=useState(false);
  const [composing,compose]=useState(false);
  const [closing,leave]=useState(false);
  const area=useRef<HTMLTextAreaElement>(null);
  const history=useRef(new EditHistory());
  const restore=useRef(copy.position);
  const conflict=!!state.conflict || state.blocked;
  const waiting=pendingPhotos(copy) || state.reading>0;
  const frozen=locked || !!copy.publishing || closing;
  const post=copy.kind==='post';
  const label=statusLabel(copy,saving,conflict,local,error);
  const canSync=online && !composing && !conflict && !frozen && !published && !waiting && !saving &&
    dirty(copy) && (!!copy.revision || hasText(copy) || !!copy.sending);
  const save=useCallback(()=>{void writer.sync().catch(()=>{});},[writer]);

  // Do not restart this timer on cursor moves, or while text is still being composed.
  useEffect(()=>{
    if(!canSync || error) return;
    const delay=setTimeout(save,copy.sending?50:1300);
    return ()=>clearTimeout(delay);
  },[canSync,error,copy.sending,draft,save]);
  useEffect(()=>{
    if(!online) return;
    const ids=writer.copy.draft.images.map(i=>localPhoto(i.url)).filter(Boolean);
    for(const id of ids) void writer.upload(id);
  },[writer,online]);
  useEffect(()=>{
    const flush=()=>{void writer.flushLocal();};
    const visibility=()=>{if(document.hidden) flush();};
    const caution=(e:BeforeUnloadEvent)=>{
      const {copy,local,reading}=writer.snapshot();
      if(reading || (dirty(copy) && hasText(copy) && local!=='ok') || copy.publishing) {e.preventDefault();e.returnValue=true;}
    };
    window.addEventListener('beforeunload',caution);
    window.addEventListener('pagehide',flush);
    document.addEventListener('visibilitychange',visibility);
    return ()=>{
      window.removeEventListener('beforeunload',caution);
      window.removeEventListener('pagehide',flush);
      document.removeEventListener('visibilitychange',visibility);
    };
  },[writer]);
  const place=(target:Copy['position'],focus:boolean)=>{
    const el=area.current;
    if(!el) return;
    if(focus) el.focus({preventScroll:true});
    el.setSelectionRange(target.start,target.end);
    el.scrollTop=target.scroll;
  };
  useLayoutEffect(()=>{
    if(!preview)place(restore.current,false);
  },[preview]);
  const track=(field:HTMLTextAreaElement)=>({
    start:field.selectionStart,end:field.selectionEnd,scroll:field.scrollTop,
  });
  function apply(next:TextStep){
    writer.edit({content:next.content},next.position);
    requestAnimationFrame(()=>place(next.position,true));
  }
  function format(kind:Format) {
    if(!area.current || composing || frozen) return;
    const before={content:draft.content,position:track(area.current)};
    const next=formatText(before,kind);
    if(next.content.length>400000)return;
    history.current.record(before,true);
    apply(next);
  }
  function undo(){
    if(composing || frozen) return;
    const step=history.current.pop();
    if(step) apply(step);
  }
  const back=async(force=false)=>{
    if(locked || closing) return;
    if(!force && local==='failed' && dirty(copy) && hasText(copy)) {set('exit');return;}
    leave(true);
    await exit();
  };
  if(published?.url) return <Published url={published.url} close={()=>void back(true)}/>;
  if(preview) return <Preview writer={writer} back={()=>display(false)}/>;
  const feedback=conflict?'另一处有更新，已暂停同步。':local==='failed' && hasText(copy)?
    '本机保存失败，未同步内容可能丢失。':error || (waiting?'还有图片待上传':!online?'已离线，重新联网后同步草稿。':'');
  return <div className="editor" onKeyDown={e=>{
    if(e.nativeEvent.isComposing || composing || e.keyCode===229 || panel || frozen) return;
    if((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='s'){
      e.preventDefault();
      if(canSync)save();
    }
  }}>
    <div className="editor-top">
      <button className="icon" aria-label="返回" disabled={frozen && !copy.publishing || locked} onClick={()=>void back()}><ArrowLeft size={21}/></button>
      <button className="plain save" aria-live="polite" disabled={!conflict && !canSync} title="立即同步" onClick={()=>conflict?set('compare'):save()}>{label}</button>
      <span className="push"/>
      <button className="icon" aria-label="更多" disabled={frozen} onClick={()=>set('settings')}><Ellipsis size={22}/></button>
      <button className="action" disabled={composing || closing || locked} onClick={()=>{
        restore.current=area.current ? track(area.current):position;
        writer.position(restore.current);
        display(true);
      }}>预览</button>
    </div>
    {copy.publishing?<Pending writer={writer}/>:feedback && <div className="banner" role="status">
      <span>{feedback}</span>
      {conflict?<button onClick={()=>set('compare')}>对照版本</button>:
        waiting?<button onClick={()=>set('photos')}>查看图片</button>:
        error && canSync?<button onClick={save}>重试</button>:
        local==='failed' && <button onClick={()=>set('settings')}>导出</button>}
    </div>}
    <div className="paper">
      {post && <input className="title" value={draft.title} readOnly={frozen} maxLength={200} aria-label="文章标题" placeholder="文章标题"
        onChange={e=>writer.edit({title:e.target.value})}
        onCompositionStart={()=>compose(true)} onCompositionEnd={()=>compose(false)}
        onKeyDown={e=>{
          if(e.key==='Enter' && !composing && !e.nativeEvent.isComposing && e.keyCode!==229){
            e.preventDefault();
            area.current?.focus();
          }
        }}/>}
      <textarea ref={area} className="writing" aria-label={post?'文章正文':'说说正文'}
        maxLength={400000} value={draft.content} placeholder={post?'写下第一段…':'记录此刻的想法…'}
        readOnly={frozen}
        onCompositionStart={()=>{history.current.record({content:draft.content,position},true);compose(true);}}
        onCompositionEnd={()=>compose(false)}
        onScroll={e=>writer.position(track(e.currentTarget))}
        onSelect={e=>writer.position(track(e.currentTarget))}
        onChange={e=>{
          const el=e.currentTarget;
          if(!composing)history.current.record({content:draft.content,position},Math.abs(el.value.length-draft.content.length)>4);
          writer.edit({content:el.value},track(el));
        }}/>
    </div>
    <div className="tools" role="group" aria-label="写作工具">
      <button className="icon" aria-label="撤销" disabled={!history.current.available || composing || frozen} onMouseDown={e=>e.preventDefault()} onClick={undo}>
        <Undo2 size={20}/>
      </button>
      <button className="icon" aria-label={'插入图片'+(draft.images.length?'，已选 '+draft.images.length+' 张':'')} disabled={frozen}
        onClick={()=>set('photos')}><ImagePlus size={20}/>{draft.images.length>0 && <small>{draft.images.length}</small>}</button>
      {session.review && online && !frozen && !conflict && <ReviewTool compact client={api} title={draft.title || (post?'未命名文章':'说说')}
        text={draft.content} area={area} persist={mode=>writer.reviewDocument(mode)}
        adopt={(doc,previous)=>{history.current=new EditHistory();writer.adopt(doc,previous);}}/>}
      {post && formats.map(([key,name,Icon],index)=><button className={index>1?'icon extra-format':'icon'} title={name} aria-label={name} key={key} disabled={composing || frozen}
        onMouseDown={e=>e.preventDefault()} onClick={()=>format(key)}><Icon size={19}/></button>)}
      {post && <button className="icon more-format" title="更多格式" aria-label="更多格式" disabled={composing || frozen}
        onMouseDown={e=>e.preventDefault()} onClick={()=>set('format')}><CaseSensitive size={21}/></button>}
      {!post && <small className="counter">{Array.from(draft.content).length} 字符</small>}
    </div>
    {panel==='format' && <Sheet title="更多格式" close={()=>set(null)}>
      {formats.slice(2).map(([key,name,Icon])=><button className="menu-row" key={key}
        onClick={()=>{set(null);format(key);}}><Icon size={19}/>{name}</button>)}
    </Sheet>}
    {panel==='settings' && <Options writer={writer} close={()=>set(null)} fork={fork}/>}
    {panel==='compare' && <Compare writer={writer} close={()=>set(null)} fork={fork}/>}
    {panel==='photos' && <ImagesPanel writer={writer} close={()=>set(null)}/>}
    {panel==='exit' && <Sheet title="本机没有保存成功" close={()=>set(null)} footer={<>
      <button className="action" onClick={()=>set(null)}>继续编辑</button>
      <button className="plain danger" onClick={()=>void back(true)}>仍然返回</button>
    </>}>
      <p>离开或刷新页面可能丢失未同步的修改。请先复制或导出。</p>
      <ExportActions copy={copy}/>
    </Sheet>}
  </div>;
}
