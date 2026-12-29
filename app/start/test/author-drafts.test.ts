import { describe, expect, test } from 'bun:test';
import { AuthorFailure, newKey, type AuthorClient } from '../../admin/src/author/client';
import { hasText, asPhoto, cacheKey, dirty, exportDraft, localItem, localPhoto, mergeLibrary, newCopy,
  pendingPhotos, sameDraft, Writer, type Copy } from '../../admin/src/author/drafts';
import { EditHistory, changedLines, formatText } from '../../admin/src/author/editing';
import { memoryArchive, ownerNamespace } from '../../admin/src/author/vault';
import { Manuscripts } from '../../admin/src/author/workspace';
import { trustedUpload } from '../../admin/src/author/Media';
import type { AuthorDocument, OperationState, PublishIntent, Receipt } from '../../shared/api/author';

const api=()=>({
  save:async (id,revision,_data,key)=>({documentId:id,revision:revision+1,action:'save',operationKey:key!}),
  upload:async()=>{throw new Error('unexpected upload');},
  preview:async (id,revision)=>({documentId:id,revision,confirmation:newKey()} as PublishIntent),
  publish:async (id,rev,_token,key)=>({documentId:id,revision:rev+1,action:'publish',operationKey:key,sourceId:10,url:'https://site.test/10'}),
  receipt:async()=>({state:'unknown'}),
  document:async()=>{throw new Error('unexpected read');},
} as Pick<AuthorClient,'document'|'receipt'|'save'|'upload'|'preview'|'publish'>);
const network=()=>new AuthorFailure(0,'UNKNOWN','结果待核实');
function data(){
  const archive=memoryArchive();
  archive.available=true;
  const client=api();
  const copy=newCopy('post');
  copy.draft={...copy.draft,title:'冬天',content:'第一行'};
  return {archive,client,copy,writer:new Writer(client,archive,copy,()=>{})};
}
function remote(copy:Copy,revision:number):AuthorDocument{
  return {documentId:copy.id,kind:copy.kind,changed:true,revision,updatedAt:100,conflict:false,
    undoProposalId:null,draft:{...copy.draft,content:'服务器上新写的句子'},source:null};
}

describe('作者编辑器离线快照与写入顺序',()=>{
  test('慢网中继续输入，回执只覆盖发出版本。重复点保存共用同一请求',async()=>{
    const {archive,client,copy,writer}=data();
    const gate=Promise.withResolvers<void>();
    const started=Promise.withResolvers<void>();
    let count=0;
    const original=client.save;
    client.save=async(...args)=>{
      count++;
      started.resolve();
      expect((await archive.read<Copy>(cacheKey(copy.id)))?.sending?.key).toBe(args[3]);
      await gate.promise;
      return original(...args);
    };
    const first=writer.sync();
    await started.promise;
    expect(writer.sync()).toBe(first);
    writer.edit({content:'我没有停下来打字'});
    gate.resolve();
    await first;
    expect(count).toBe(1);
    expect(writer.copy).toMatchObject({revision:1,dirty:true,draft:{content:'我没有停下来打字'}});
    await writer.sync();
    expect(count).toBe(2);
    expect(writer.copy).toMatchObject({revision:2,dirty:false});
    writer.position({start:1,end:6,scroll:98});
    expect(dirty(writer.copy)).toBe(false);
    await writer.close();
    expect(await archive.read(cacheKey(copy.id))).toEqual(writer.copy);
  });
  for(const committed of [true,false])test('保存请求中断可恢复 · '+(committed?'查到原回执':'原编号重试'),async()=>{
    const {archive,client,copy,writer}=data();
    let previous:Receipt;
    const sent:string[]=[];
    const original=client.save;
    client.save=async(...args)=>{
      sent.push(args[3]!);
      const result=await original(...args);
      if(sent.length===1){previous=result;throw network();}
      return result;
    };
    await expect(writer.sync()).rejects.toThrow('结果待核实');
    writer.edit({content:'后来的一句'});
    await writer.close();
    const saved=await archive.read<Copy>(cacheKey(copy.id));
    expect(saved!.sending?.draft.content).toBe('第一行');
    const book=new Manuscripts(client,archive,[saved!]);
    const next=await book.open(localItem(saved!),true);
    client.receipt=async key=>{
      expect(key).toBe(sent[0]!);
      return committed?{state:'committed',receipt:previous}:{state:'unknown'};
    };
    await next.synced();
    expect(next.copy.revision).toBe(2);
    expect(next.copy.draft.content).toBe('后来的一句');
    expect(next.copy.sending).toBeNull();
    expect(sent.length).toBe(committed?2:3);
    expect(new Set(sent).size).toBe(2);
  });
  test('仅移动选区不触发写操作。后端 JSONB 字段顺序不影响选段校对',async()=>{
    const {client,writer}=data();
    writer.edit({images:[{alt:'图',cover:false,url:'/uploads/a.png'}]});
    await writer.sync();
    const draft={tags:[],images:[{url:'/uploads/a.png',alt:'图',cover:false}],categoryIds:[],content:'第一行',title:'冬天'};
    client.document=async()=>({...remote(writer.copy,1),draft});
    expect(sameDraft(writer.copy.draft,draft)).toBeTrue();
    expect((await writer.reviewDocument('load')).revision).toBe(1);
    expect(sameDraft(draft,{...draft,tags:['春']})).toBeFalse();
  });
  test('发现版本变化后停止覆盖。另存与稍后继续都保留两端文字',async()=>{
    const {client,archive,copy}=data();
    copy.revision=1;
    const book=new Manuscripts(client,archive,[copy]);
    client.document=async()=>remote(copy,2);
    const one=await book.open(localItem(copy),true);
    expect(one.snapshot().conflict?.revision).toBe(2);
    await expect(one.sync()).rejects.toThrow('有新版');
    const two=await book.fork();
    expect(two.copy.id).not.toBe(copy.id);
    expect(two.copy.revision).toBe(0);
    expect(two.copy.draft.content).toBe('第一行');
    expect(book.all()).toHaveLength(2);
    await book.close();
    const reopened=await book.open(localItem(copy),true);
    client.document=async()=>remote(copy,3);
    await expect(reopened.useServer()).rejects.toThrow('又有新版本');
    expect(reopened.copy.draft.content).toBe('第一行');
    await reopened.useServer();
    expect(reopened.copy.draft.content).toBe('服务器上新写的句子');
    expect(reopened.copy.revision).toBe(3);
    expect(reopened.snapshot().conflict).toBeNull();
  });
  test('旧草稿绑定到已存在的稳定编号，打开本身不保存编辑',async()=>{
    const {client,archive,copy}=data();
    let called=0;
    client.save=async(_id,revision,data,key)=>{
      called++;
      expect(data).toEqual({edit:'open',kind:'post',sourceId:-13});
      expect(revision).toBe(0);
      return {documentId:copy.id,revision:2,action:'open',operationKey:key!};
    };
    client.document=async id=>{expect(id).toBe(copy.id);return remote(copy,2);};
    const book=new Manuscripts(client,archive,[]);
    const current=await book.open({...localItem(copy),documentId:null,sourceId:-13},true);
    await current.sync();
    expect(dirty(current.copy)).toBe(false);
    expect(called).toBe(1);
  });
});

describe('发布与预览',()=>{
  test('取消后没有公开结果，期间改字使确认失效，连点只发布一次',async()=>{
    const {client,writer}=data();
    const original=client.publish;
    let writes=0;
    client.publish=async(...args)=>{writes++;return original(...args);};
    const cancelled=await writer.requestConfirmation();
    expect(writes).toBe(0);
    writer.edit({content:'改'});
    await writer.publish(cancelled);
    expect(writes).toBe(0);
    const next=await writer.requestConfirmation();
    await Promise.all([writer.publish(next),writer.publish(next)]);
    expect(writes).toBe(1);
    expect(writer.snapshot().published?.sourceId).toBe(10);
    await writer.publish(next);
    expect(writes).toBe(1);
  });
  test('没有明确回执时禁止重发。重新登录读取原发布结果',async()=>{
    const {client,archive,writer,copy}=data();
    let result:OperationState={state:'unknown'};
    let writes=0;
    const original=client.publish;
    client.publish=async(...args)=>{
      result={state:'committed',receipt:await original(...args)};writes++;throw network();
    };
    const plan=await writer.requestConfirmation();
    await expect(writer.publish(plan)).rejects.toThrow('结果待核实');
    await writer.close();
    const pending=await archive.read<Copy>(cacheKey(copy.id));
    expect(pending?.publishing).toBeTruthy();
    const book=new Manuscripts(client,archive,[pending!]);
    const restored=await book.open(localItem(pending!),true);
    restored.edit({content:'不能修改待核实的稿件'});
    await restored.publish(plan);
    expect(restored.copy.draft.content).toBe('第一行');
    client.receipt=async key=>{expect(key).toBe(pending!.publishing!.key);return result;};
    await restored.checkResult();
    expect(restored.copy.publishing).toBeNull();
    expect(restored.copy.working).toBeFalse();
    expect(restored.copy.url).toBe('https://site.test/10');
    expect(writes).toBe(1);
  });
  test('找不到回执时只核对旧版和撤销确认，不自动重发',async()=>{
    const {client,writer,copy}=data();
    let sends=0,plans=0;
    const original=client.preview;
    client.publish=async()=>{sends++;throw network();};
    client.preview=async(...args)=>{plans++;return original(...args);};
    client.document=async()=>({...remote(copy,1),draft:copy.draft});
    await expect(writer.publish(await writer.requestConfirmation())).rejects.toThrow();
    await writer.checkResult();
    expect(writer.copy.publishing).toBeTruthy();
    await writer.resetConfirmation();
    expect(writer.copy.publishing).toBeNull();
    expect(sends).toBe(1);
    expect(plans).toBe(2);
    expect(writer.snapshot().published).toBeNull();
  });
  test('冲突阻止确认并提供版本对照',async()=>{
    const {client,writer,copy}=data();
    client.preview=async()=>{throw new AuthorFailure(412,'STALE','有新版');};
    client.document=async()=>remote(copy,3);
    await expect(writer.requestConfirmation()).rejects.toThrow('有新版');
    expect(writer.snapshot().conflict?.revision).toBe(3);
    expect(writer.copy.draft.content).toBe('第一行');
  });
  test('相册只交回文件名、拒绝读取或内容截断，均不留占位，也不发出上传',async()=>{
    const {writer,client,archive,copy}=data();
    let sent=0;
    client.upload=async()=>{sent++;throw network();};
    const denied=new File(['data'],'a.png');
    denied.arrayBuffer=async()=>{throw new DOMException('missing','NotReadableError');};
    const cut=new File(['bytes'],'b.jpg',{type:'image/jpeg'});
    cut.arrayBuffer=async()=>new ArrayBuffer(2);
    for(const missing of [denied,cut,new File([],'empty.png',{type:'image/png'})]) {
      await expect(writer.choosePhoto(missing)).rejects.toThrow('无法读取');
    }
    writer.edit({content:'仍可输入'});
    await writer.sync();
    expect(sent).toBe(0);
    expect(await archive.list('photo/')).toHaveLength(0);
    expect(writer.copy.draft.images).toEqual([]);
    expect((await archive.read<Copy>(cacheKey(copy.id)))?.draft.content).toBe('仍可输入');
    await writer.close();
  });
  test('批量选图按选择顺序读取，隔离失效的文件句柄，重试使用当时的字节',async()=>{
    const {writer,client,archive}=data();
    const delayed=Promise.withResolvers<ArrayBuffer>();
    const a=new File(['1'],'first.png');
    const b=new File(['2'],'later.jpg',{type:'image/jpeg'});
    let read=0;
    const started=Promise.withResolvers<void>();
    a.arrayBuffer=()=>{started.resolve();return delayed.promise;};
    b.arrayBuffer=async()=>{read++;return Uint8Array.of(50).buffer;};
    const uploaded:string[]=[];
    client.upload=async(_id,blob)=>{uploaded.push(await blob.text());throw network();};
    const picks=[writer.choosePhoto(a),writer.choosePhoto(b)];
    await started.promise;
    expect(read).toBe(0);
    expect(writer.copy.draft.images).toHaveLength(0);
    await expect(writer.requestConfirmation()).rejects.toThrow('读取');
    delayed.resolve(Uint8Array.of(49).buffer);
    await Promise.all(picks);
    b.arrayBuffer=async()=>{throw new Error('picker closed');};
    const ids=writer.copy.draft.images.map(p=>localPhoto(p.url));
    expect(ids).toHaveLength(2);
    expect(await (await archive.photo(ids[0]!))?.text()).toBe('1');
    expect((await archive.photo(ids[0]!))?.type).toBe('image/png');
    expect(await (await archive.photo(ids[1]!))?.text()).toBe('2');
    await writer.upload(ids[1]!);
    expect(uploaded).toEqual(['1','2','2']);
    expect(read).toBe(1);
    await writer.close();
  });
  test('关闭时取消尚未读完的图片，迟到的结果不能写入原稿或发请求',async()=>{
    const {writer,client,archive,copy}=data();
    const gate=Promise.withResolvers<ArrayBuffer>();
    const bad=new File(['a'],'first.png');
    bad.arrayBuffer=()=>gate.promise;
    let uploaded=0;
    client.upload=async()=>{uploaded++;throw network();};
    const picks=[writer.choosePhoto(bad),writer.choosePhoto(new File(['b'],'last.png'))];
    await writer.close();
    gate.resolve(Uint8Array.of(97).buffer);
    await Promise.all(picks);
    expect(uploaded).toBe(0);
    expect((await archive.read<Copy>(cacheKey(copy.id)))?.draft.images).toEqual([]);
    expect(await archive.list('photo/')).toHaveLength(0);
    expect(writer.blobs.size).toBe(0);
  });
  test('批量选图遇到单张读取错误仍向后处理，停止读取不会影响随后新选的文件',async()=>{
    const {writer,archive,client}=data();
    const blocked=Promise.withResolvers<ArrayBuffer>();
    const started=Promise.withResolvers<void>();
    const cloud=new File(['X'],'cloud.jpg',{type:'image/jpeg'});
    cloud.arrayBuffer=()=>{started.resolve();return blocked.promise;};
    const sent:string[]=[];
    client.upload=async(_id,blob)=>{sent.push(await blob.text());throw network();};
    const first=writer.choosePhoto(new File([],'empty.png')).catch(e=>e.code);
    const good=writer.choosePhoto(new File(['Y'],'b.png'));
    const delayed=writer.choosePhoto(cloud);
    const old=writer.choosePhoto(new File(['Z'],'old.png'));
    await started.promise;
    expect(await first).toBe('PHOTO_READ');
    expect(writer.snapshot().reading).toBe(2);
    writer.cancelPhotos();
    expect(writer.snapshot().reading).toBe(0);
    const fresh=writer.choosePhoto(new File(['E'],'new.png'));
    await fresh;
    blocked.resolve(Uint8Array.of(88).buffer);
    await Promise.all([good,delayed,old]);
    expect(sent).toEqual(['Y','E']);
    expect(writer.copy.draft.images).toHaveLength(2);
    expect(await archive.list('photo/')).toHaveLength(2);
    expect(writer.snapshot().reading).toBe(0);
    await writer.close();
  });
  test('多图重连最多并发两张。等待中移除、重复重试与上传中移除均不复活旧引用',async()=>{
    const {writer,archive,client}=data();
    const gate=Promise.withResolvers<void>();
    const queued=Promise.withResolvers<void>();
    const stop=writer.subscribe(()=>{
      if(Object.values(writer.snapshot().uploads).filter(s=>s==='排队中').length===3) queued.resolve();
    });
    let active=0,peak=0;
    const sent:string[]=[];
    client.upload=async(id,blob)=>{
      active++;peak=Math.max(peak,active);
      sent.push(await blob.text());
      await gate.promise;
      active--;
      return {id,url:'/api/v1/pictures/'+id,title:'',width:10,height:10,size:8,createdAt:1,origin:'author'};
    };
    const batch=[...'12345'].map(n=>writer.choosePhoto(new File([n],n+'.png')));
    await queued.promise;
    stop();
    const ids=writer.copy.draft.images.map(i=>localPhoto(i.url));
    expect(ids).toHaveLength(5);
    await writer.upload(ids[1]!);
    await writer.upload(ids[4]!);
    writer.images(writer.copy.draft.images.filter((_,i)=>i!==0 && i!==2).map((p,i)=>({...p,alt:'文字'+i})));
    gate.resolve();
    await Promise.all(batch);
    expect(peak).toBe(2);
    expect(sent).toEqual(['1','2','4','5']);
    expect(writer.copy.draft.images.map(i=>i.url)).toEqual([1,3,4].map(i=>'/api/v1/pictures/'+ids[i]));
    expect(writer.copy.draft.images.map(i=>i.alt)).toEqual(['文字0','文字1','文字2']);
    expect(writer.snapshot().uploads).toEqual({});
    await writer.close();
    expect(await archive.list('photo/')).toHaveLength(0);
  });
  test('照片未写入磁盘时，正文落盘也不能显示为本机已保存',async()=>{
    const {writer,archive,client}=data();
    archive.putPhoto=async()=>{throw new Error('disk full');};
    client.upload=async()=>{throw network();};
    await writer.choosePhoto(new File(['a'],'city.png'));
    await writer.flushLocal();
    expect(writer.snapshot().local).toBe('failed');
    const id=localPhoto(writer.copy.draft.images[0]!.url);
    expect(await writer.blobs.get(id)?.text()).toBe('a');
    client.upload=async key=>({id:key,url:'/api/v1/pictures/'+key,title:'',width:10,height:10,size:8,createdAt:1,origin:'author'});
    await writer.upload(id);
    expect(writer.blobs.size).toBe(0);
    expect(writer.snapshot().local).toBe('ok');
    await writer.close();
  });
  test('上传后写回新链接失败，已保存的本机照片仍能恢复',async()=>{
    const {writer,archive,client,copy}=data();
    client.upload=async()=>{throw network();};
    await writer.choosePhoto(new File(['a'],'city.png'));
    await writer.flushLocal();
    const id=localPhoto(writer.copy.draft.images[0]!.url);
    const write=archive.write;
    archive.write=async()=>{throw new Error('disk full');};
    client.upload=async key=>({id:key,url:'/api/v1/pictures/'+key,title:'',width:10,height:10,size:8,createdAt:1,origin:'author'});
    await writer.upload(id);
    expect(writer.snapshot().local).toBe('failed');
    expect((await archive.read<Copy>(cacheKey(copy.id)))?.draft.images[0]?.url).toBe('local:'+id);
    expect(await (await archive.photo(id))?.text()).toBe('a');
    archive.write=write;
    await writer.flushLocal();
    expect(await archive.photo(id)).toBeNull();
    expect(writer.snapshot().local).toBe('ok');
    await writer.close();
  });
  test('本机选图失败后可以继续打字，重新打开并独立重试，保留顺序与替代文本',async()=>{
    const {archive,client,copy,writer}=data();
    client.upload=async()=>{throw network();};
    await writer.choosePhoto(new File(['photo'],'i.jpg',{type:'image/jpeg'}));
    const original=writer.copy.draft.images[0]!;
    const id=localPhoto(original.url);
    writer.edit({content:'继续输入',images:[{...original,alt:'河岸',cover:true}]});
    expect(pendingPhotos(writer.copy)).toBeTrue();
    expect(exportDraft(writer.copy)).not.toContain('local:');
    await expect(writer.sync()).rejects.toThrow('还有图片待上传');
    await writer.close();
    const draft=await archive.read<Copy>(cacheKey(copy.id));
    expect(await (await archive.photo(id))?.text()).toBe('photo');
    const book=new Manuscripts(client,archive,[draft!]);
    const later=await book.open(localItem(draft!),false);
    const fork=await book.fork();
    const other=localPhoto(fork.copy.draft.images[0]!.url);
    expect(other).not.toBe(id);
    expect(later.copy.draft.content).toBe('继续输入');
    fork.images([]);
    await book.close();
    expect(await archive.photo(other)).toBeNull();
    expect(await archive.photo(id)).toBeTruthy();
    const resolved=await book.open(localItem(draft!),true);
    client.upload=async(key,blob)=>{
      expect(key).toBe(id);
      expect(await blob.text()).toBe('photo');
      return {id:key,url:'/api/v1/pictures/'+key,title:'',width:10,height:10,size:8,createdAt:1,origin:'author'};
    };
    await resolved.upload(id);
    expect(resolved.copy.draft.images[0]).toEqual({url:'/api/v1/pictures/'+id,alt:'河岸',cover:true});
    expect(await archive.photo(id)).toBeNull();
    await resolved.sync();
    expect(dirty(resolved.copy)).toBeFalse();
  });
  test('上传中关闭编辑器，延迟响应不能删除另一个编辑器仍需的图片',async()=>{
    const {archive,client,copy,writer}=data();
    const hold=Promise.withResolvers<void>(),started=Promise.withResolvers<void>();
    client.upload=async id=>{
      started.resolve();
      await hold.promise;
      return {id,url:'/api/v1/pictures/'+id,title:'',width:10,height:10,size:8,createdAt:1,origin:'author'};
    };
    const busy=writer.choosePhoto(new File(['test'],'city.png'));
    await started.promise;
    await writer.close();
    hold.resolve();await busy;
    const durable=await archive.read<Copy>(cacheKey(copy.id));
    const id=localPhoto(durable!.draft.images[0]!.url);
    expect(id).toBeTruthy();
    expect(await (await archive.photo(id))?.text()).toBe('test');
  });
  test('空白稿、跨站与设备隐私',async()=>{
    const {archive,writer}=data();
    expect(hasText(newCopy('moment'))).toBeFalse();
    const site='https://reader.test';
    expect(ownerNamespace({site,ownerId:1})).not.toBe(ownerNamespace({site,ownerId:2}));
    expect(ownerNamespace({site,ownerId:1})).not.toBe(ownerNamespace({site:'https://other.test',ownerId:1}));
    for(const url of ['https://unrelated.invalid/uploads/test','/api/link','/uploads/../private','/uploads/%2F..','//attacker.invalid/x']) {
      expect(trustedUpload(url,site)).toBe('');
    }
    expect(trustedUpload('/uploads/a.jpeg?auth=secret',site)).toBe('https://reader.test/uploads/a.jpeg');
    expect(()=>asPhoto(new Blob(['html'],{type:'text/html'}),'f.jpg')).toThrow();
    archive.write=async()=>{throw new Error('denied');};
    await writer.flushLocal();
    expect(writer.snapshot().local).toBe('failed');
    expect(dirty(writer.copy)).toBeTrue();
  });
  test('真实发布内容不被本机未发布编辑替代，离线关键词筛选不串稿',()=>{
    const {copy}=data();
    const live={...localItem(copy),title:'公开',status:'published' as const,changed:false,url:'https://reader.test/3'};
    expect(mergeLibrary([live],[copy],'','published','')[0]).toMatchObject({title:'公开',changed:true});
    expect(mergeLibrary([live],[copy],'','draft','')).toHaveLength(1);
    expect(mergeLibrary([live],[copy],'','draft','第一行')[0].title).toBe('冬天');
    expect(mergeLibrary([live],[copy],'','draft','不匹配')).toHaveLength(0);
    expect(mergeLibrary([],[copy],'moment','','')).toHaveLength(0);
  });
});

test('长稿含 CRLF、表情与中文的格式选区和分组撤销不损坏后续文字',()=>{
  const history=new EditHistory();
  const prefix='起句\r\n🌲';
  const body=prefix+'正文'+'测试'.repeat(30000)+'末尾标记';
  const from=prefix.length-1;
  const first={content:body,position:{start:from,end:from+2,scroll:312}};
  const next=formatText(first,'bold');
  expect(next.content.slice(0,prefix.length+6)).toEqual(prefix+'**正文**');
  expect(next.content.endsWith('末尾标记')).toBeTrue();
  expect(next.position).toEqual({start:from+2,end:from+4,scroll:312});
  const link=formatText(first,'link');
  expect(link.content.replace(/\r\n/g,'\n').slice(link.position.start,link.position.end)).toBe('https://');
  history.record(first,true,1);
  history.record({...next,position:{start:0,end:0,scroll:0}},false,30);
  history.record({content:'其它',position:{start:1,end:1,scroll:0}},false,200);
  expect(history.pop()?.content===next.content).toBeTrue();
  expect(history.pop()?.content===body).toBeTrue();
  expect(history.available).toBeFalse();
});

test('版本对照定位到第一个变化的行，不把不同换行方式当作正文变化',()=>{
  const prefix='山路和松树。\n'.repeat(1200);
  expect(changedLines(prefix+'手机',prefix+'电脑')).toEqual({line:1201,mine:'手机',theirs:'电脑'});
  expect(changedLines('a\r\nb','a\nb')).toBeNull();
  expect(changedLines('尾段','尾段\n补充')).toMatchObject({line:2,mine:'已到文末'});
});
