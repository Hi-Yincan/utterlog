import type { AuthorSession } from '../../../shared/api/author';

export type Archive={
  available:boolean;
  read<T>(name:string):Promise<T | null>;
  list<T>(prefix:string):Promise<T[]>;
  write(name:string,value:unknown):Promise<void>;
  putPhoto(id:string,blob:Blob):Promise<void>;
  photo(id:string):Promise<Blob|null>;
  remove(name:string):Promise<void>;
  close():void;
};
type Sealed={ iv:Uint8Array<ArrayBuffer>; bytes:ArrayBuffer; type:string; stamp:string };
const utf=new TextEncoder();
const decode=new TextDecoder();
const DB='utterlog-author-v1';
const range=(prefix:string)=>IDBKeyRange.bound(prefix,prefix+'\uffff');
function result<T>(request:IDBRequest<T>):Promise<T>{
  return new Promise((resolve,reject)=>{
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
function committed(tx:IDBTransaction) {
  return new Promise<void>((resolve,reject)=>{
    tx.oncomplete=()=>resolve();
    tx.onabort=tx.onerror=()=>reject(tx.error);
  });
}
const openDb=()=>{
  const open=indexedDB.open(DB,1);
  open.onupgradeneeded=()=>{
    open.result.createObjectStore('keys');
    open.result.createObjectStore('entries');
  };
  return result(open);
};
export function ownerNamespace(session:Pick<AuthorSession,'site'|'ownerId'>) {
  return JSON.stringify([session.site,session.ownerId])+'/';
}
async function openKey(db:IDBDatabase,scope:string) {
  const next=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const tx=db.transaction('keys','readwrite');
  const store=tx.objectStore('keys');
  const key=await result(store.get(scope)) as CryptoKey|undefined;
  if (!key) store.put(next,scope);
  await committed(tx);
  return key??next;
}

// The key is non-extractable and scoped to this browser profile. Encryption at rest does
// not protect against script execution on the same origin. Only mount after authentication.
export async function openArchive(session:AuthorSession):Promise<Archive> {
  const scope=ownerNamespace(session);
  const db=await openDb();
  const key=await openKey(db,scope);
  const version=new Map<string,string>();
  db.onversionchange=()=>db.close();
  const entries=()=>db.transaction('entries').objectStore('entries');
  function algorithm(name:string,iv:Uint8Array<ArrayBuffer>) {
    return {name:'AES-GCM',iv,additionalData:utf.encode(scope+name)};
  }
  async function read(name:string) {
    const value=await result(entries().get(scope+name)) as Sealed|undefined;
    if (!value) return null;
    const bytes=await crypto.subtle.decrypt(algorithm(name,value.iv),key,value.bytes);
    version.set(name,value.stamp);
    return {bytes,type:value.type};
  }
  // Serialize crypto and I/O. A slow, older encryption must not win over later input.
  let tail=Promise.resolve();
  const enqueue=(task:()=>Promise<void>)=>{
    const pending=tail.then(task);
    tail=pending.catch(()=>{});
    return pending;
  };
  async function change(name:string,data:Sealed|null){
    const tx=db.transaction('entries','readwrite');
    const store=tx.objectStore('entries');
    const current=await result(store.get(scope+name)) as Sealed|undefined;
    if (current?.stamp!==version.get(name)) throw new Error('LOCAL_CHANGED');
    if (data) store.put(data,scope+name);
    else store.delete(scope+name);
    await committed(tx);
    if (data) version.set(name,data.stamp);
    else version.delete(name);
  }
  const save=(name:string,data:unknown,photo?:Blob)=>enqueue(async()=>{
    const raw=photo ? await photo.arrayBuffer() : utf.encode(JSON.stringify(data));
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const bytes=await crypto.subtle.encrypt(algorithm(name,iv),key,raw);
    await change(name,{iv,bytes,type:photo?.type||'',stamp:crypto.randomUUID()});
  });
  async function json<T>(name:string) {
    const data=await read(name);
    return data ? JSON.parse(decode.decode(data.bytes)) as T : null;
  }
  return {
    available:true,
    async read<T>(name:string){await tail;return json<T>(name);},
    async list<T>(prefix:string){
      await tail;
      const names=await result(entries().getAllKeys(range(scope+prefix)));
      const items=await Promise.all(names.map(k=>json<T>(String(k).slice(scope.length))));
      return items.filter((item):item is Awaited<T>&{}=>item!==null) as T[];
    },
    write:(name,value)=>save(name,value),
    putPhoto:(id,photo)=>save('photo/'+id,null,photo),
    async photo(id){
      await tail;
      const data=await read('photo/'+id);
      return data ? new Blob([data.bytes],{type:data.type}):null;
    },
    remove:name=>enqueue(()=>change(name,null)),
    close(){void tail.finally(()=>db.close());},
  };
}

// Private windows and full disks can deny persistence. Editing and export must still work.
// This adapter deliberately never reports a durable save.
export function memoryArchive():Archive {
  const values=new Map<string,unknown>();
  return {
    available:false,
    async read<T>(name:string){return (values.get(name) as T)??null;},
    async list<T>(prefix:string){return [...values].filter(([k])=>k.startsWith(prefix)).map(([,v])=>v as T);},
    async write(name,value){values.set(name,value);},
    async putPhoto(id,photo){values.set('photo/'+id,photo);},
    async photo(id){return (values.get('photo/'+id) as Blob)??null;},
    async remove(name){values.delete(name);},
    close(){values.clear();},
  };
}
