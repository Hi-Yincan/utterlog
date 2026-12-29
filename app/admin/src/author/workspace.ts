import type { AuthorDocument, DocumentKind, LibraryItem } from '../../../shared/api/author';
import { AuthorClient, AuthorFailure, newKey } from './client';
import { cacheKey, dirty, fromServer, hasText, localPhoto, newCopy, Writer, type Copy } from './drafts';
import type { Archive } from './vault';

type Source=Pick<AuthorClient,'document'|'save'|'receipt'|'preview'|'publish'|'upload'>;

// The list mirrors one authenticated account. It is never shared with an admin JWT,
// a visitor page, or any other owner who next signs in on the same browser.
export class Manuscripts {
  private copies=new Map<string,Copy>();
  current:Writer|null=null;
  constructor(private api:Source,readonly archive:Archive,entries:Copy[]){
    for(const copy of entries)this.remember(copy);
  }
  all(){return Array.from(this.copies.values());}
  private remember=(copy:Copy)=>{
    if(copy.revision || hasText(copy) || copy.sending) this.copies.set(copy.id,copy);
    else this.copies.delete(copy.id);
  };
  private edit(copy:Copy,conflict:AuthorDocument|null=null){
    this.remember(copy);
    this.current=new Writer(this.api,this.archive,copy,this.remember,conflict);
    return this.current;
  }
  create(kind:DocumentKind){return this.edit(newCopy(kind));}
  async open(item:LibraryItem,online:boolean) {
    let id=item.documentId;
    if(!id && item.sourceId) {
      if(!online)throw new AuthorFailure(0,'OFFLINE','尚未在本机打开过这份稿件');
      const bound=await this.api.save(newKey(),0,{edit:'open',sourceId:item.sourceId,kind:item.kind});
      id=bound.documentId??null;
    }
    if(!id)throw new AuthorFailure(409,'INVALID','请刷新内容列表');
    const local=this.copies.get(id);
    // Leave a previous operation in charge of resolving its own receipt. Do not
    // misclassify our in-flight revision as a conflict with another editor.
    if(local && (!online || !local.revision || local.sending || local.publishing))return this.edit(local);
    if(!online) throw new AuthorFailure(0,'OFFLINE','这份稿件需要联网读取');
    let remote:AuthorDocument;
    try {remote=await this.api.document(id);}
    catch(e) {
      if(local && (!(e instanceof AuthorFailure) || e.status===0 || e.status>=500))return this.edit(local);
      throw e;
    }
    const unsynced=local && dirty(local);
    const divergence=remote.conflict || (!!unsynced && local.revision!==remote.revision);
    const selected=unsynced ? local : fromServer(remote,local?.position);
    return this.edit(selected,divergence ? remote : null);
  }
  async fork(){
    const original=this.current;
    if(!original)throw new AuthorFailure(409,'NO_COPY','请重新打开原稿');
    const {draft,kind,position}=original.copy;
    const next=newCopy(kind);
    next.draft={...draft,images:[]};
    next.position={...position};
    const localBlobs=new Map<string,Blob>();
    // Independent local references prevent removing a pending picture in one copy from
    // breaking another. Uploaded media remains a reusable site reference.
    for(const image of draft.images) {
      const key=localPhoto(image.url);
      if(!key){next.draft.images.push(image);continue;}
      const data=original.blobs.get(key)??await this.archive.photo(key);
      if(!data)throw new AuthorFailure(409,'MISSING_IMAGE','有一张待上传照片无法读取，请先补充或移除');
      const id=newKey();
      localBlobs.set(id,data);
      await this.archive.putPhoto(id,data);
      next.draft.images.push({...image,url:'local:'+id});
    }
    await this.archive.write(cacheKey(next.id),next);
    await original.close();
    const writer=this.edit(next);
    for (const [key,blob] of localBlobs)writer.blobs.set(key,blob);
    return writer;
  }
  async close(){
    await this.current?.close();
    this.current=null;
  }
  async logout(){
    await this.close();
    await Promise.all(this.all().filter(c=>!dirty(c)).map(c=>this.archive.remove(cacheKey(c.id)).catch(()=>{})));
    this.archive.close();
  }
}
