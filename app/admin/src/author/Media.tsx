import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, ImageOff, ImagePlus, Images, Trash2 } from 'lucide-react';
import type { AuthorImage, AuthorMedia } from '../../../shared/api/author';
import { maxPictures, pictureId } from '../../../shared/api/pictures';
import { Loader, Problem, Sheet, timeAgo, useRead, useWorkspace } from './common';
import { localPhoto, type Writer } from './drafts';
import { messageOf } from './client';

export function trustedUpload(url:string,site:string){
  try {
    const parsed=new URL(url,site);
    if(parsed.origin===site && !parsed.username && !parsed.password && /^\/uploads\/[^/]/.test(parsed.pathname) &&
       !/%(?:2f|5c|2e|25)/i.test(parsed.pathname)) return parsed.origin+parsed.pathname;
  } catch { /* No external assets on private pages. */ }
  return '';
}
export function Photo({url,alt,writer}:{url:string;alt:string;writer?:Writer}){
  const {archive,api,session}=useWorkspace();
  const [entry,set]=useState<{url:string;src:string}|null>(null);
  const [failed,fail]=useState('');
  const waiting=useRef<HTMLSpanElement>(null);
  const src=entry?.url===url?entry.src:'';
  useEffect(()=>{
    let address='';
    const ctrl=new AbortController();
    fail('');
    async function load(){
      const local=localPhoto(url);
      const id=pictureId(url);
      const data=local ? writer?.blobs.get(local) ?? await archive.photo(local) :
        id ? await api.picture(id,ctrl.signal) : null;
      if(ctrl.signal.aborted) return;
      address=data ? URL.createObjectURL(data) : '';
      const src=address || trustedUpload(url,session.site);
      if(src) set({url,src});
      else fail(url);
    }
    // Native loading="lazy" only defers the final <img>. The private fetch or
    // local decryption must wait for the surrounding scroll area as well.
    const start=()=>{
      if(!ctrl.signal.aborted)void load().catch(()=>{if(!ctrl.signal.aborted)fail(url);});
    };
    const placeholder=waiting.current;
    let observer:IntersectionObserver|undefined;
    if(placeholder && typeof IntersectionObserver!=='undefined'){
      observer=new IntersectionObserver(entries=>{
        if(!observer || !entries.some(e=>e.isIntersecting))return;
        observer.disconnect();
        observer=undefined;
        start();
      },{root:placeholder.closest('.sheet-body,.scroll'),rootMargin:'96px 0px'});
      observer.observe(placeholder);
    } else start();
    return ()=>{
      observer?.disconnect();
      ctrl.abort();
      if(address) URL.revokeObjectURL(address);
    };
  },[api,archive,session.site,url,writer]);
  if(failed===url) return <span className="missing-photo"><ImageOff size={18}/>{alt || '图片未载入'}</span>;
  return src?<img alt={alt} src={src} loading="lazy" referrerPolicy="no-referrer" onError={()=>fail(url)}/>:
    <span className="photo-wait" ref={waiting} role="img" aria-hidden={!alt} aria-label={alt}>载入中</span>;
}

export function MediaGrid({pick}:{pick?:(image:AuthorMedia)=>void}){
  const {api,refresh,online}=useWorkspace();
  const [page,to]=useState(1);
  const [selected,select]=useState<AuthorMedia|null>(null);
  const {data,error,reload,loading}=useRead(()=>api.media(page),[page,refresh,online].join('/'));
  const top=useRef<HTMLDivElement>(null);
  const move=(page:number)=>{
    to(page);
    top.current?.scrollIntoView({block:'start'});
  };
  return <div ref={top} className="media-grid">
    {error && <Problem text={error} retry={reload}/>}
    {loading && !data && <Loader/>}
    {data && !data.items.length && <p className="empty">暂无可用图片</p>}
    {data?.items.map(entry=><button key={entry.origin+entry.id} onClick={()=>pick ? pick(entry) : select(entry)} type="button">
      <span className="frame"><Photo url={entry.url} alt=""/></span>
      <span className="one-line">{entry.title || '照片'}</span>
      <small>{entry.origin==='author'?'作者上传':'站点媒体'}</small>
    </button>)}
    {(page>1 || data?.more) && <div className="pager">
      <button className="icon" aria-label="上一页" disabled={page===1} onClick={()=>move(page-1)}><ChevronLeft size={18}/></button>
      <small>第 {page} 页</small>
      <button className="icon" aria-label="下一页" disabled={!data?.more} onClick={()=>move(page+1)}><ChevronRight size={18}/></button>
    </div>}
    {selected && <Sheet title="图片详情" close={()=>select(null)}>
      <div className="full-photo"><Photo url={selected.url} alt={selected.title}/></div>
      <h3>{selected.title || '照片'}</h3>
      <p className="muted">{selected.width?selected.width+' × '+selected.height+' · ':''}
        {Math.ceil(selected.size/1024)} KB · {timeAgo(selected.createdAt,true)}</p>
    </Sheet>}
  </div>;
}

export function ImagesPanel({writer,close}:{writer:Writer;close:()=>void}){
  const {online}=useWorkspace();
  const {copy,uploads,reading}=useSyncExternalStore(writer.subscribe,writer.snapshot);
  const [library,browse]=useState(false);
  const [note,say]=useState('');
  const picker=useRef<HTMLInputElement>(null);
  const images=copy.draft.images;
  const post=copy.kind==='post';
  const atLimit=images.length>=maxPictures;
  function move(index:number,to:number){
    const result=[...images];
    const [entry]=result.splice(index,1);
    if(entry && to>=0 && to<images.length){
      result.splice(to,0,entry);
      writer.images(result);
    }
  }
  const change=(index:number,fields:Partial<AuthorImage>)=>writer.images(images.map((p,i)=>i===index?
    {...p,...fields}:fields.cover ? {...p,cover:false}:p));
  const done=library?()=>browse(false):close;
  function choose(files:FileList|null){
    if(!files?.length)return;
    const room=maxPictures-images.length;
    say(files.length>room?'每篇最多 20 张，本次只读取前 '+room+' 张。':'');
    for(let i=0;i<Math.min(room,files.length);i++) {
      void writer.choosePhoto(files[i]!).catch(e=>say(messageOf(e)));
    }
  }
  return <Sheet title={library?'从媒体库选择':'图片 · '+images.length+' / '+maxPictures}
    close={done} locked={reading>0} footer={reading>0 ? <>
      <span role="status">正在读取图片，剩余 {reading} 张</span>
      <button className="action" onClick={()=>writer.cancelPhotos()}>停止读取</button>
    </> : <button className="primary" onClick={done}>{library?'返回图片':'完成'}</button>}>
    {note && <Problem text={note}/>}
    {library ? <MediaGrid pick={photo=>{
      if(images.some(item=>item.url===photo.url)){say('这张图已经添加了');return;}
      writer.images([...images,{url:photo.url,alt:'',cover:false}]);
      say('');
      browse(false);
    }}/> : <>
      <div className="actions">
        <input ref={picker} type="file" hidden multiple accept="image/jpeg,image/webp,image/png,image/heic,image/heif,.heic,.heif" aria-label="从设备选择图片"
          onChange={e=>choose(e.currentTarget.files)} onClick={e=>{e.currentTarget.value='';}}/>
        <button className="action" onClick={()=>picker.current?.click()} disabled={atLimit || reading>0}><ImagePlus size={18}/>选照片</button>
        <button className="action" onClick={()=>browse(true)} disabled={!online || atLimit || reading>0}><Images size={18}/>媒体库</button>
      </div>
      <p className="help">每张最多 16 MB。上传时校正方向，去除定位信息，最长边缩至 2560 像素。HEIC 无法处理时请改用 JPEG。</p>
      {images.map(({url,alt,cover},i)=>{
        const local=localPhoto(url);
        const status=uploads[local];
        return <div key={url} className="photo-row">
          <span className="frame"><Photo writer={writer} url={url} alt={alt}/></span>
          <label>
            <span>{i+1} · {cover?'封面':'配图'}<small>{local ? status || '待上传' : '已上传'}</small></span>
            <input aria-label={'第 '+(i+1)+' 张图片的替代文本'} placeholder="替代文本" value={alt} maxLength={300} onChange={e=>change(i,{alt:e.target.value})}/>
          </label>
          <div className="photo-actions">
            {post && <button aria-pressed={cover} onClick={()=>change(i,{cover:!cover})}>{cover?<><Check size={16}/>封面</>:'设为封面'}</button>}
            {local && status!=='上传中' && status!=='排队中' && <button disabled={!online} onClick={()=>void writer.upload(local)}>重试上传</button>}
            <span className="push"/>
            <button aria-label={'图片 '+(i+1)+' 上移'} className="icon" disabled={i===0} onClick={()=>move(i,i-1)}><ArrowUp size={17}/></button>
            <button aria-label={'图片 '+(i+1)+' 下移'} className="icon" disabled={i+1===images.length} onClick={()=>move(i,i+1)}><ArrowDown size={17}/></button>
            <button aria-label={'移除图片 '+(i+1)} className="icon danger" onClick={()=>writer.images(images.filter((_,index)=>index!==i))}><Trash2 size={17}/></button>
          </div>
        </div>;
      })}
      {images.length>0 && <p className="help">{post && '除封面外的'}图片按顺序显示在文末。移除引用会保留媒体库中的图片。</p>}
    </>}
  </Sheet>;
}
