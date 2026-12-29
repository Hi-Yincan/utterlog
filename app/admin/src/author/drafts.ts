import type { AuthorDocument, AuthorDraft, AuthorImage, DocumentKind, LibraryItem, PublishIntent, Receipt } from '../../../shared/api/author';
import { articleMarkdown, imageMarkdown, imageTypes, maxImageBytes, maxPictures } from '../../../shared/api/pictures';
import { AuthorClient, AuthorFailure, messageOf, newKey } from './client';
import type { Archive } from './vault';

export type Position={start:number;end:number;scroll:number};
export type Copy={
  id:string;kind:DocumentKind;draft:AuthorDraft;position:Position;revision:number;touched:number;
  dirty:boolean;url:string|null;sourceId:number|null;working:boolean;
  sending:{key:string;revision:number;draft:AuthorDraft}|null;
  publishing:{key:string;revision:number}|null;
};
export const localPhoto=(url:string)=>url.startsWith('local:')?url.slice(6):'';
export const pendingPhotos=(entry:Copy)=>entry.draft.images.some(p=>!!localPhoto(p.url));
export const hasText=(entry:Copy)=>Boolean(entry.draft.title || entry.draft.content || entry.draft.images.length);
export const dirty=(entry:Copy)=>!!(entry.dirty || entry.publishing || entry.sending);
export function newCopy(kind:DocumentKind,id=newKey()):Copy {
  return {id,kind,revision:0,draft:{title:'',content:'',categoryIds:[],tags:[],images:[]},position:{start:0,end:0,scroll:0},
    touched:Date.now(),dirty:true,sourceId:null,url:null,working:true,sending:null,publishing:null};
}
export function fromServer(doc:AuthorDocument,position?:Position):Copy {
  const fresh=newCopy(doc.kind,doc.documentId);
  return {...fresh,draft:doc.draft,position:position??fresh.position,revision:doc.revision,working:doc.changed,
    dirty:false,sourceId:doc.source?.id??null,url:doc.source?.url??null,touched:doc.updatedAt*1000};
}
export const heading=(copy:Copy)=>copy.kind==='post' ? copy.draft.title.trim() || '未命名文章' :
  Array.from(copy.draft.content.trim()).slice(0,60).join('')||'未完成的说说';
export function exportDraft(copy:Copy) {
  const images=copy.draft.images.filter(i=>!localPhoto(i.url));
  const cover=images.find(i=>i.cover);
  const content=articleMarkdown({...copy.draft,images});
  return [copy.draft.title?'# '+copy.draft.title:'',cover?imageMarkdown(cover.alt,cover.url):'',content,
    pendingPhotos(copy)?'> 还有本机图片待补，导出仅含已上传的图片地址。':''].filter(Boolean).join('\n\n');
}
export const todayOrder=(a:Copy,b:Copy)=>b.touched-a.touched;

export function localItem(copy:Copy):LibraryItem {
  return { documentId:copy.id,sourceId:copy.sourceId,kind:copy.kind,changed:copy.working || dirty(copy),
    title:copy.draft.title,excerpt:copy.draft.content.slice(0,120),updatedAt:Math.floor(copy.touched/1000),
    status:copy.url?'published':'draft',url:copy.url };
}
export function mergeLibrary(remote:LibraryItem[],local:Copy[],kind:string,status:string,query:string) {
  const q=query.trim().toLowerCase();
  const changed=new Set(local.filter(dirty).map(c=>c.id));
  if(status==='published') return remote.map(item=>item.documentId && changed.has(item.documentId)?{...item,changed:true}:item);
  const rows=local.filter(c=>dirty(c) && (c.revision>0 || hasText(c)) && (!kind || c.kind===kind) &&
    (!q || c.draft.title.toLowerCase().includes(q) || c.draft.content.toLowerCase().includes(q))).map(localItem);
  return [...rows,...remote.filter(r=>!r.documentId || !changed.has(r.documentId))].sort((a,b)=>b.updatedAt-a.updatedAt);
}
export function asPhoto(file:Blob,name:string) {
  if(file.size>maxImageBytes) throw new AuthorFailure(413,'PHOTO_SIZE','每张图片最多 16 MB');
  const ext=name.toLowerCase().split('.').pop();
  const type=file.type || (ext==='jpg'?'image/jpeg':'image/'+ext);
  if(!imageTypes.some(t=>t===type)) throw new AuthorFailure(415,'PHOTO_TYPE','请选择 JPEG、PNG、WebP 或 HEIC 照片');
  return file.type===type ? file : new Blob([file],{type});
}

type Client=Pick<AuthorClient,'document'|'receipt'|'save'|'upload'|'preview'|'publish'>;
type State={
  copy:Copy; saving:boolean;local:'pending'|'ok'|'failed';error:string;
  conflict:AuthorDocument|null; published:Receipt|null; locked:boolean;
  uploads:Record<string,string>; reading:number; blocked:boolean;
};
function fail(code:string,message:string):never {throw new AuthorFailure(409,code,message);}
export const cacheKey=(id:string)=>'draft/'+id;
export const sameDraft=(a:AuthorDraft,b:AuthorDraft)=>
  a.content===b.content && a.title===b.title && a.categoryIds.length===b.categoryIds.length &&
  a.categoryIds.every((id,i)=>id===b.categoryIds[i]) && a.tags.length===b.tags.length &&
  a.tags.every((tag,i)=>tag===b.tags[i]) && a.images.length===b.images.length &&
  a.images.every(({url,alt,cover},i)=>{
    const image=b.images[i];
    return image?.url===url && image.alt===alt && image.cover===cover;
  });

// The HTTP revision, device-only edits and an uncertain request are distinct. Persisting a new
// character never changes the immutable snapshot being sent, even on a very slow connection.
export class Writer {
  private state:State;
  private timer:ReturnType<typeof setTimeout>|null=null;
  private listeners=new Set<()=>void>();
  private generation=0;
  private active=true;
  private saving:Promise<void>|null=null;
  private online=()=>typeof navigator==='undefined' || navigator.onLine!==false;
  private intake={tail:Promise.resolve()};
  private uploading=new Set<string>();
  private uploadQueue:Array<()=>void>=[];
  private retired=new Set<string>();
  // Only keep an extra in-memory copy if writing the photo to the archive failed.
  readonly blobs=new Map<string,Blob>();
  constructor(readonly api:Client,readonly archive:Archive,copy:Copy,private onChange:(copy:Copy)=>void,
    initialConflict:AuthorDocument|null=null) {
    this.state={copy,saving:false,local:archive.available?'ok':'failed',error:'',conflict:initialConflict,published:null,locked:false,uploads:{},reading:0,blocked:false};
  }
  get copy(){return this.state.copy;}
  snapshot=()=>this.state;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  private patch(change:Partial<State>) {
    this.state={...this.state,...change};
    this.listeners.forEach(fn=>fn());
  }
  private store(copy:Copy,immediately=false) {
    if(this.copy.draft.images!==copy.draft.images) {
      const remaining=new Set(copy.draft.images.map(i=>i.url));
      for(const {url} of this.copy.draft.images){
        const id=localPhoto(url);
        if(id && !remaining.has(url)){
          this.blobs.delete(id);
          this.retired.add(id);
        }
      }
    }
    this.patch({copy,local:this.archive.available && !this.blobs.size?'pending':'failed'});
    this.onChange(copy);
    if(this.timer) clearTimeout(this.timer);
    this.timer=null;
    if(immediately) return this.flushLocal();
    this.timer=setTimeout(()=>{void this.flushLocal();},120);
    return Promise.resolve();
  }
  async flushLocal(){
    if(this.timer) clearTimeout(this.timer);
    this.timer=null;
    const copy=this.copy;
    const generation=++this.generation;
    try {
      if (!copy.revision && !hasText(copy) && !copy.sending) await this.archive.remove(cacheKey(copy.id));
      else await this.archive.write(cacheKey(copy.id),copy);
      if(generation!==this.generation || copy!==this.copy)return;
      this.patch({local:this.archive.available && !this.blobs.size?'ok':'failed'});
      // A failed or superseded draft write can leave the old reference on
      // disk. Only the latest successful write may retire its local bytes.
      for(const id of this.retired) {
        if(generation!==this.generation || copy!==this.copy)break;
        if(!copy.draft.images.some(i=>i.url==='local:'+id)){
          await this.archive.remove('photo/'+id).then(()=>this.retired.delete(id),()=>{});
        }
      }
    } catch {
      if(generation===this.generation) this.patch({local:'failed'});
    }
  }
  edit(fields:Partial<AuthorDraft>,position=this.copy.position){
    if (!this.active || this.state.locked || this.copy.publishing || this.state.published) return;
    this.patch({error:this.copy.sending && !this.state.saving ? this.state.error : ''});
    void this.store({...this.copy,draft:{...this.copy.draft,...fields},dirty:true,working:true,position,touched:Date.now()});
  }
  position(position:Position){
    // Selection changes must not mark the document dirty or restart the server debounce.
    if(JSON.stringify(this.copy.position)!==JSON.stringify(position)) void this.store({...this.copy,position});
  }
  private async conflict() {
    try { this.patch({conflict:await this.api.document(this.copy.id)}); }
    catch {this.patch({blocked:true});}
  }
  private async send() {
    const current=this.copy;
    if(current.publishing || this.state.published) fail('PUBLISH_PENDING','请先核对发布结果');
    if(this.state.conflict || this.state.blocked) fail('CONFLICT','有新版，请先对照修改');
    if(pendingPhotos(current)) fail('IMAGES','还有图片待上传');
    if(!this.online()) fail('OFFLINE','离线中，联网后可同步');
    if(!current.dirty && !current.sending) return;
    const snapshot=current.sending??{key:newKey(),revision:current.revision,draft:current.draft};
    if(!current.sending) await this.store({...this.copy,sending:snapshot},true);
    if(!this.active) return;
    try {
      const previous=current.sending ? await this.api.receipt(snapshot.key) : null;
      const result=previous?.state==='committed'?previous.receipt:await this.api.save(current.id,snapshot.revision,
        {edit:'save',draft:snapshot.draft,kind:current.kind},snapshot.key);
      if(result.documentId!==current.id || result.revision!==snapshot.revision+1 || result.action!=='save') {
        fail('BAD_RECEIPT','回执不匹配，请刷新后检查');
      }
      const changed=!sameDraft(snapshot.draft,this.copy.draft);
      await this.store({...this.copy,sending:null,dirty:changed,working:true,revision:result.revision},true);
      this.patch({error:''});
    } catch (err) {
      if(err instanceof AuthorFailure && err.status>0 && err.status<500 && err.code!=='SESSION_EXPIRED') {
        await this.store({...this.copy,sending:null},true);
        if([409,412,404].includes(err.status)) await this.conflict();
      }
      throw err;
    }
  }
  sync():Promise<void>{
    if(this.saving) return this.saving;
    this.patch({saving:true,error:''});
    this.saving=this.send().catch(error=>{
      this.patch({error:messageOf(error)});
      throw error;
    }).finally(()=>{
      this.saving=null;
      this.patch({saving:false});
    });
    return this.saving;
  }
  async synced(){
    // Finalizing holds editing still. Drain a previous uncertain save before the newer snapshot.
    if(this.saving) await this.saving;
    if(this.copy.sending || this.copy.dirty) await this.sync();
    if(this.copy.dirty) await this.sync();
    if(!this.copy.revision || dirty(this.copy) || this.state.conflict || this.state.blocked) fail('STALE','请先同步并核对稿件');
  }
  async reviewDocument(mode:'load'|'sync'){
    if(mode==='sync') await this.synced();
    if(!this.copy.revision) fail('EMPTY','尚未同步这篇稿件');
    const doc=await this.api.document(this.copy.id);
    if(doc.conflict || doc.revision!==this.copy.revision || dirty(this.copy) || !sameDraft(doc.draft,this.copy.draft)) {
      this.patch({conflict:doc});
      fail('STALE','请先核对当前版本');
    }
    return doc;
  }
  adopt(doc:AuthorDocument,previous:string) {
    if (this.copy.id!==doc.documentId || dirty(this.copy) || this.copy.draft.content!==previous) {
      this.patch({conflict:doc});
      return;
    }
    void this.store(fromServer(doc,this.copy.position),true);
  }
  async useServer(){
    const remote=await this.api.document(this.copy.id);
    const prior=this.state.conflict;
    if (!prior || remote.revision!==prior.revision || prior.source?.version!==remote.source?.version) {
      this.patch({conflict:remote});
      fail('STALE','又有新版本，请再次核对');
    }
    if (remote.conflict) {
      if(!remote.source?.draft) fail('RESTRICTED','请在完整后台处理原文');
      await this.api.save(remote.documentId,remote.revision,{edit:'reload',baseline:remote.source.version});
    }
    const actual=remote.conflict ? await this.api.document(remote.documentId) : remote;
    this.patch({conflict:actual.conflict ? actual : null,blocked:false,error:''});
    await this.store(fromServer(actual),true);
  }
  cancelPhotos() {
    // An OS-backed File can take time to download. Discard late bytes and leave
    // any photos already saved with the draft alone.
    this.intake={tail:Promise.resolve()};
    this.patch({reading:0});
  }
  async choosePhoto(file:File){
    if(!this.active || this.state.locked || this.copy.publishing || this.state.published)return;
    if(this.copy.draft.images.length+this.state.reading>=maxPictures) fail('MAX_PHOTOS','每篇最多添加 20 张图片');
    const {type}=asPhoto(file,file.name);
    const batch=this.intake;
    const current=()=>this.active && batch===this.intake;
    this.patch({reading:this.state.reading+1});
    // Read in picker order, one original at a time. Never persist a local:
    // reference to a missing file or retain a provider-owned handle for retry.
    const staged=batch.tail.then(async()=>{
      if(!current())return;
      const bytes=await file.arrayBuffer().catch(()=>null);
      if(!current())return;
      if(!bytes?.byteLength || bytes.byteLength!==file.size) {
        throw new AuthorFailure(422,'PHOTO_READ','无法读取这张照片，请下载原图后重新选择。');
      }
      const blob=new Blob([bytes],{type});
      const id=newKey();
      const stored=await this.archive.putPhoto(id,blob).then(()=>true,()=>false);
      if(!current()){
        if(stored)await this.archive.remove('photo/'+id).catch(()=>{});
        return;
      }
      if(!stored){
        this.blobs.set(id,blob);
        this.patch({uploads:{...this.state.uploads,[id]:'未能保存在本机，请保持页面打开'}});
      }
      this.edit({images:[...this.copy.draft.images,{url:'local:'+id,alt:'',cover:false}]});
      await this.flushLocal();
      return id;
    }).finally(()=>{
      if(current())this.patch({reading:this.state.reading-1});
    });
    batch.tail=staged.then(()=>{},()=>{});
    const id=await staged;
    if(id && this.active && this.online()) await this.upload(id);
  }
  async upload(id:string) {
    const url='local:'+id;
    const needed=()=>this.active && this.online() && this.copy.draft.images.some(i=>i.url===url);
    if(this.uploading.has(id) || !needed()) return;
    // Bound decrypted image bodies on mobile, including after an offline restart.
    this.uploading.add(id);
    let message='';
    try {
      if(this.uploading.size>2) {
        this.patch({uploads:{...this.state.uploads,[id]:'排队中'}});
        await new Promise<void>(resume=>this.uploadQueue.push(resume));
        if(!needed())return;
      }
      this.patch({uploads:{...this.state.uploads,[id]:'上传中'}});
      const blob=this.blobs.get(id)??await this.archive.photo(id);
      if(!needed())return;
      if(!blob) fail('PHOTO_GONE','请移除此项并重新选图');
      const photo=await this.api.upload(id,blob);
      // A newly opened writer can retry with the same ID. It still needs the bytes.
      if(!this.active || !this.copy.draft.images.some(i=>i.url===url)) return;
      this.edit({images:this.copy.draft.images.map(i=>i.url===url?{...i,url:photo.url}:i)});
      await this.flushLocal();
    } catch(error) {
      message=messageOf(error);
    } finally {
      this.uploading.delete(id);
      this.uploadQueue.shift()?.();
      if(this.active){
        const uploads={...this.state.uploads};
        if(message && this.copy.draft.images.some(i=>i.url===url)) uploads[id]=message;
        else delete uploads[id];
        this.patch({uploads});
      }
    }
  }
  images(images:AuthorImage[]) {
    this.edit({images});
  }
  async requestConfirmation() {
    if(this.state.reading) fail('PHOTO_READING','正在读取图片，请稍后核对');
    if (this.state.locked || this.state.published || this.copy.publishing) fail('BUSY','正在核对');
    this.patch({locked:true,error:''});
    try {
      await this.synced();
      const plan=await this.api.preview(this.copy.id,this.copy.revision);
      if(plan.documentId!==this.copy.id || plan.revision!==this.copy.revision) fail('STALE','请重新预览');
      return plan;
    } catch(error) {
      if(error instanceof AuthorFailure && error.status===412) await this.conflict();
      throw error;
    } finally { this.patch({locked:false}); }
  }
  private async accept(receipt:Receipt) {
    if(receipt.action!=='publish' || receipt.documentId!==this.copy.id || !receipt.revision || !receipt.url) {
      fail('BAD_RECEIPT','发布回执不完整，请先核对');
    }
    await this.store({...this.copy,publishing:null,revision:receipt.revision,url:receipt.url,
      sourceId:receipt.sourceId??null,working:false,dirty:false,touched:Date.now()},true);
    this.patch({published:receipt,error:''});
  }
  async publish(plan:PublishIntent) {
    if(this.state.reading || this.state.locked || this.state.saving || dirty(this.copy) || this.state.conflict || this.state.published ||
        plan.documentId!==this.copy.id || plan.revision!==this.copy.revision) return;
    if(!this.online()) fail('OFFLINE','联网后请重新核对');
    const key=newKey();
    this.patch({locked:true,error:''});
    try {
      await this.store({...this.copy,publishing:{key,revision:plan.revision}},true);
      const result=await this.api.publish(this.copy.id,plan.revision,plan.confirmation,key);
      await this.accept(result);
    } catch(error) {
      if(error instanceof AuthorFailure && error.status>0 && error.status<500 && error.code!=='BAD_RECEIPT') {
        await this.store({...this.copy,publishing:null},true);
        if(error.status===412) await this.conflict();
      }
      this.patch({error:messageOf(error)});
      throw error;
    } finally {this.patch({locked:false});}
  }
  async checkResult() {
    const pending=this.copy.publishing;
    if(!pending || this.state.locked) return;
    this.patch({locked:true});
    try {
      const receipt=await this.api.receipt(pending.key);
      if(receipt.state==='committed') await this.accept(receipt.receipt);
      else {
        // Check the document independently. A fresh preview on the same revision invalidates
        // the old confirmation, but never automatically issues a second publication request.
        const doc=await this.api.document(this.copy.id);
        if(doc.revision!==pending.revision || doc.conflict) {
          const again=await this.api.receipt(pending.key);
          if(again.state==='committed') await this.accept(again.receipt);
          else this.patch({conflict:doc});
        } else this.patch({error:'尚未查到回执，请稍后再查，或重新核对版本。'});
      }
    } finally {this.patch({locked:false});}
  }
  async resetConfirmation(){
    if (!this.copy.publishing || this.state.locked) return;
    await this.checkResult();
    if (!this.copy.publishing || this.state.published) return;
    // A fresh preview is a fence against a delayed previous request. A concurrent
    // publication has to check the same source and revision under lock.
    if(this.state.locked) return;
    this.patch({locked:true});
    try {
      if(!this.state.conflict) await this.api.preview(this.copy.id,this.copy.revision);
      await this.store({...this.copy,publishing:null},true);
      this.patch({error:'请重新核对版本，未提交新的发布请求。'});
    } finally {this.patch({locked:false});}
  }
  async close() {
    this.active=false;
    this.cancelPhotos();
    await this.flushLocal();
    if(this.saving) await this.saving.catch(()=>{});
    await this.flushLocal();
  }
}
