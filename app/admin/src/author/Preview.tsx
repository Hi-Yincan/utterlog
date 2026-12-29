import { Component, lazy, Suspense, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowLeft, Check, ExternalLink } from 'lucide-react';
import type { PublishIntent } from '../../../shared/api/author';
import { Loader, Original, Problem, Sheet, timeAgo, useWorkspace } from './common';
import { pendingPhotos, type Writer } from './drafts';
import { Photo } from './Media';
import { messageOf } from './client';

const Reader=lazy(()=>import('./Reader'));
class PreviewBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  override state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  override render(){
    return this.state.failed?<Problem text="暂时无法显示预览。可以先返回编辑或导出草稿。"/>:this.props.children;
  }
}
function displayUrl(raw:string){
  try{return decodeURI(raw).replace(/[\p{Cc}\p{Bidi_Control}]/gu,'');}
  catch{return raw;}
}
export function Published({url,close}:{url:string;close:()=>void}){
  return <div className="centered">
    <section className="outcome">
      <Check size={36}/><h1>已经发布</h1>
      <p>{displayUrl(url)}</p>
      <div className="actions"><button className="primary" onClick={close}>完成</button><Original url={url}/></div>
    </section>
  </div>;
}

export function Pending({writer}:{writer:Writer}){
  const {online}=useWorkspace();
  const {error,locked}=useSyncExternalStore(writer.subscribe,writer.snapshot);
  const [note,set]=useState('');
  const run=async (reset:boolean)=>{
    set('');
    try { if(reset)await writer.resetConfirmation(); else await writer.checkResult(); }
    catch(e){set(messageOf(e));}
  };
  return <div className="pending">
    <h3>结果待核实</h3>
    <p role="status">{note || error || '请先查询这次发布的回执。'}</p>
    <div className="actions">
      <button className="primary" disabled={!online || locked} onClick={()=>void run(false)}>查询回执</button>
      <button className="plain" disabled={!online || locked} onClick={()=>void run(true)}>重新核对版本</button>
    </div>
  </div>;
}

export function Preview({writer,back}:{writer:Writer;back:()=>void}){
  const {session,online}=useWorkspace();
  const {copy,locked,error,conflict,blocked}=useSyncExternalStore(writer.subscribe,writer.snapshot);
  const [plan,show]=useState<PublishIntent|null>(null);
  const [note,say]=useState('');
  const check=async()=>{
    say('');
    try{
      const result=await writer.requestConfirmation();
      if(result.site!==session.site || result.kind!==copy.kind || result.visibility!=='public') {
        say('站点或可见性已变化，请重新打开稿件。');
        return;
      }
      show(result);
    } catch(e) {say(messageOf(e));}
  };
  const confirm=async()=>{
    if(!plan) return;
    try{await writer.publish(plan);}
    catch(e){say(messageOf(e));}
    finally{show(null);}
  };
  const replace=plan?.effect==='replace';
  const remaining=copy.publishing?'':!online?'离线中，联网后可发布':conflict || blocked?'已有新版，请返回编辑核对':
    pendingPhotos(copy)?'请先返回编辑，完成图片上传':copy.url && !copy.working?'已是公开版本':'';
  return <div className="editor preview">
    <div className="editor-top">
      <button className="plain" disabled={locked} onClick={back}><ArrowLeft size={18}/>编辑</button>
      <strong>读者预览</strong>
      <span className="push"/>
      {copy.url && <Original url={copy.url}/>}
    </div>
    <PreviewBoundary>
      <Suspense fallback={<Loader label="准备预览…"/>}>
        <div className="scroll">
          <Reader copy={copy} writer={writer}/>
          <p className="help preview-help">预览会暂停外部资源和跳转。页面样式以站点主题为准。</p>
        </div>
        <div className="publish-bar">
          {copy.publishing?<Pending writer={writer}/>:<>
            {(note || error || remaining) && <p role="status">{note || remaining || error}</p>}
            <button className="primary" disabled={!!remaining || locked} onClick={()=>void check()}>
              {locked?'核对中…':copy.url?'更新原文':'发布'}
            </button>
          </>}
        </div>
      </Suspense>
    </PreviewBoundary>
    {plan && <Sheet title={replace?'替换公开版本':'发布到站点'} locked={locked} close={()=>show(null)} footer={<>
      <button className="action" disabled={locked} onClick={()=>show(null)}>取消</button>
      <button className="primary" disabled={!online || locked} onClick={()=>void confirm()}>
        {locked?'提交中…':replace?'确认替换':'确认发布'}<ExternalLink size={16}/>
      </button>
    </>}>
      <div className="confirmation">
        {plan.cover && <span className="frame"><Photo url={plan.cover} alt="文章封面"/></span>}
        <h3>{plan.title}</h3>
      </div>
      <dl>
        <dt>站点</dt><dd>{plan.site}</dd>
        <dt>可见范围</dt><dd>立即公开，所有人可见</dd>
        <dt>内容</dt><dd>{plan.kind==='post'?'文章':'说说'} · 第 {plan.revision} 版 · {plan.photos} 张图</dd>
        {plan.kind==='post' && <><dt>封面</dt><dd>{plan.cover?'已选择':'无封面'}</dd></>}
        {replace && plan.originalUpdatedAt && <><dt>原文更新于</dt><dd>{timeAgo(plan.originalUpdatedAt,true)}</dd></>}
      </dl>
      {plan.priorUrl && <Original url={plan.priorUrl}/>}
      <p className="help">{replace?'确认后，读者将看到这次修改。':'确认后，将生成新的公开链接。'}</p>
    </Sheet>}
  </div>;
}
