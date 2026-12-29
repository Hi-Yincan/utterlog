import { expect, test } from 'bun:test';
import sharp from 'sharp';
import { doc, draft, integration, openSource, origin, put, request, save, unwrap, uuid, workspace, writeHeaders } from './support/author';
import { siteOverview } from '../src/server/author-inbox';
import type { AuthorOverview } from '../../shared/api/inbox';
import { findOperation, library } from '../src/server/author';
import { preview, publish } from '../src/server/author-publication';
import { getPicture, mediaList, publicPhoto, receivePicture } from '../src/server/author-pictures';
import { createPost, updatePost } from '../src/backend/services/posts';
import { getPostById, listMoments } from '../src/backend/public-read';
import { deleteMoment, getMoment } from '../src/backend/services/moments';
import { table } from '../src/backend/config';
import { sql } from '../src/backend/db/client';
import { linkedPictures, preparePhoto } from '../src/backend/author/pictures';
import { articleMarkdown, pictureUrl } from '../../shared/api/pictures';
import type { AuthorMedia, LibraryPage, MediaPage, OperationState, PublishIntent, Receipt } from '../../shared/api/author';

const upload=(token:string,id:string,bytes:Buffer,mime='image/jpeg')=>receivePicture(
  new Request(origin+'/api/v1/author/media/'+id,{
    method:'PUT',headers:{'x-utterlog-client':'native',authorization:'Bearer '+token,'content-type':mime},
    body:new Uint8Array(bytes),
  }),id);
const photo=(id:string)=>publicPhoto(new Request('https://example.test'+pictureUrl(id)),id);
const plan=(token:string,id:string,rev:number)=>preview(
  request('documents/'+id+'/preview','POST',token,undefined,writeHeaders(rev,id)),id);
const confirm=(token:string,id:string,rev:number,confirmation:string,key:string=uuid())=>publish(
  request('documents/'+id+'/publish','POST',token,{confirmation},writeHeaders(rev,id,key)),id);
const sample=()=>sharp({create:{width:120,height:60,channels:3,background:'#4b6f91'}})
  .withMetadata({orientation:6}).withExifMerge({IFD0:{Artist:'SENSITIVE-DO-NOT-KEEP'},IFD3:{GPSLatitudeRef:'N',GPSLatitude:'10/1 20/1 11/1'}})
  .jpeg().toBuffer();

test('照片按方向旋转并去除定位、作者与缩略图，格式伪装、HEIC 失败与压缩炸弹受限',async()=>{
  const bytes=await sample();
  const before=await sharp(bytes).metadata();
  expect(before.orientation).toBe(6);
  expect(before.exif).toBeDefined();
  const {data}=await preparePhoto(bytes,'image/jpeg');
  const after=await sharp(data).metadata();
  expect(after).toMatchObject({width:60,height:120,format:'webp'});
  for (const field of [after.exif,after.xmp,after.iptc,after.orientation,after.icc]) expect(field).toBeUndefined();
  expect(data.includes('SENSITIVE-DO-NOT-KEEP')).toBeFalse();
  await expect(preparePhoto(bytes,'image/png')).rejects.toThrow();
  await expect(preparePhoto(Buffer.from('missing'),'image/heic')).rejects.toThrow('JPEG');
  await expect(preparePhoto(Buffer.from('<svg/>'),'image/svg+xml')).rejects.toThrow();
  await expect(preparePhoto(new Uint8Array(16*1024*1024+1),'image/png')).rejects.toThrow('16 MB');
});
test('代码、普通链接与 Markdown 引用图片分开，只有显式图片才能获得授权',()=>{
  const id=uuid();
  const url=pictureUrl(id);
  const text='`![alt]('+url+')`\n\n[link]('+url+')';
  expect(linkedPictures('post',draft(text))).toEqual([]);
  expect(linkedPictures('post',draft(text+'\n\n![图]('+url+')'))).toEqual([id]);
  expect(()=>linkedPictures('post',draft('![图](blob:missing)'))).toThrow();
});

integration('作者端确认、发布与私有图片',()=>{
  const me=workspace();
  const other=workspace();
  test('只允许本人上传和选择，未发布不可读，重试相同字节有效，重复编号替换拒绝',async()=>{
    const id=uuid(),bytes=await sample();
    const uploaded=await unwrap<AuthorMedia>(await upload(me.a,id,bytes));
    expect(uploaded).toMatchObject({id,width:60,height:120,url:pictureUrl(id)});
    expect(await unwrap(await upload(me.b,id,bytes))).toEqual(uploaded);
    const another=await sharp(bytes).resize(28).jpeg().toBuffer();
    expect((await upload(me.a,id,another)).status).toBe(409);
    const privateResponse=await getPicture(request('media/'+id,'GET',me.a),id);
    expect(privateResponse.headers.get('content-type')).toBe('image/webp');
    expect(privateResponse.headers.get('cache-control')).toContain('no-store');
    expect((await getPicture(request('media/'+id,'GET',other.a),id)).status).toBe(404);
    const page=await unwrap<MediaPage>(await mediaList(request('media','GET',me.b)));
    expect(page.items.some(i=>i.id===id)).toBeTrue();
    expect(JSON.stringify(page)).not.toContain('source_hash');
    expect((await photo(id)).status).toBe(404);
    const copy=uuid();
    expect((await put(other.a,copy,'*',save('![他人图片]('+pictureUrl(id)+')'))).ok).toBeTrue();
    expect((await plan(other.a,copy,1)).status).toBe(409);
    expect((await photo(id)).status).toBe(404);
  });
  test('工作区显示实际存储量，额度调整不影响读图和重复上传',async()=>{
    const limit=process.env.AUTHOR_MEDIA_MIB;
    const summary=async(token:string)=>unwrap<AuthorOverview>(await siteOverview(request('overview','GET',token)));
    try{
      delete process.env.AUTHOR_MEDIA_MIB;
      const id=uuid(),bytes=await sample();
      const before=await summary(me.a);
      const saved=await unwrap<AuthorMedia>(await upload(me.a,id,bytes));
      expect(before.mediaLimit).toBe(32*1024*1024);
      expect((await summary(me.b)).mediaBytes).toBe(before.mediaBytes+saved.size);
      expect((await summary(other.b)).mediaBytes).toBe(0);
      process.env.AUTHOR_MEDIA_MIB='0';
      expect((await upload(me.a,uuid(),bytes)).status).toBe(409);
      expect((await summary(me.b)).mediaLimit).toBe(0);
      expect(await unwrap(await upload(me.a,id,bytes))).toEqual(saved);
      expect((await getPicture(request('media/'+id,'GET',me.b),id)).status).toBe(200);
    }finally{
      if(limit===undefined)delete process.env.AUTHOR_MEDIA_MIB;
      else process.env.AUTHOR_MEDIA_MIB=limit;
    }
  });
  test('从回执单独读到的说说和列表使用同一互动计数，只统计已通过的评论', async () => {
    const [created] = await sql.unsafe(`insert into ${table('moments')} (author_id, content, visibility, is_pinned)
      values ($1, $2, 'public', true) returning id`, [me.userId, uuid()]);
    const id = Number(created.id);
    await sql.unsafe(`insert into ${table('moment_likes')} (moment_id, visitor_token)
      values ($1, $2), ($1, $3)`, [id, uuid(), uuid()]);
    await sql.unsafe(`insert into ${table('moment_comments')} (moment_id,author_name,content,status,created_at)
      select $1, '读者', '坐在窗边', status, 1 from unnest(array['pending','approved','spam','trash']) as status`, [id]);
    const moment = await getMoment(id);
    expect(moment).toMatchObject({ id, like_count: 2, comment_count: 1 });
    const list = await listMoments({ perPage: 50 });
    expect(list.data.moments.find(row => row.id === id)).toMatchObject({ id, like_count: 2, comment_count: 1 });
    await sql.unsafe(`update ${table('moments')} set visibility='private' where id=$1`, [id]);
    expect(await getMoment(id)).toBeNull();
    expect(await getMoment(id, true)).toMatchObject({ id, visibility: 'private' });
    await deleteMoment(id);
    expect(await getMoment(id, true)).toBeNull();
    await expect(deleteMoment(id)).rejects.toMatchObject({ status: 404 });
  });
  test('有图说说断线后按原键核对，确认只生效一次。切回私密立刻收回读取',async()=>{
    const pic=uuid(),id=uuid(),key=uuid();
    const asset=await unwrap<AuthorMedia>(await upload(me.a,pic,await sample()));
    const content='码头的晚霞 '+uuid();
    const data={edit:'save',kind:'moment',draft:{...draft(content,''),images:[{url:asset.url,cover:false,alt:'黄昏'}]}};
    expect((await put(me.a,id,'*',data)).ok).toBeTrue();
    const intent=await unwrap<PublishIntent>(await plan(me.a,id,1));
    expect(intent).toMatchObject({documentId:id,effect:'publish',kind:'moment',visibility:'public',photos:1});
    expect(intent.reader?.map(item=>item.kind)).toEqual(['text','image']);
    expect(intent.reader?.[0]?.spans[0]?.text).toBe(content);
    expect((await photo(pic)).status).toBe(404);
    expect((await confirm(me.b,id,1,intent.confirmation)).status).toBe(409);
    expect((await confirm(me.a,id,1,uuid())).status).toBe(409);
    expect((await doc(me.a,id)).source).toBeNull();
    const replies=await Promise.all([1,2,3].map(()=>confirm(me.a,id,1,intent.confirmation,key)));
    expect(replies.map(r=>r.status)).toEqual([200,200,200]);
    expect(replies.filter(r=>r.headers.has('idempotency-replayed'))).toHaveLength(2);
    const result=await unwrap<Receipt>(replies[0]);
    expect((await unwrap<OperationState>(await findOperation(request('operations/'+key,'GET',me.b),key)))).toEqual({
      state:'committed',receipt:result,
    });
    expect(result.url).toBe(intent.site+'/moments#moment-'+result.sourceId);
    const published=await getMoment(result.sourceId!);
    expect(published).toMatchObject({content,images:[asset.url],image_alts:['黄昏']});
    expect((await sql.unsafe(`select id from ${table('moments')} where content=$1`,[content])).length).toBe(1);
    expect((await photo(pic)).ok).toBeTrue();
    expect((await confirm(me.a,id,1,intent.confirmation)).status).toBe(412);
    expect((await doc(me.b,id)).conflict).toBeFalse();
    await sql.unsafe(`update ${table('moments')} set visibility='private' where id=$1`,[result.sourceId!]);
    expect((await photo(pic)).status).toBe(404);
    expect((await plan(me.a,id,2)).status).toBe(409);
  });
  test('长文封面、正文、脚注和标签保留。预览取消不写，电脑抢先修改后拒绝旧确认并可另存',async()=>{
    const id=uuid(),pic=uuid(),pic2=uuid();
    for (const p of [pic,pic2]) await unwrap(await upload(me.a,p,await sample()));
    const text='旅途😀\n'.repeat(1600)+'\n```dart\nprint(123);\n```\n\n尾声[^1]\n\n[^1]: 终点。';
    const data={edit:'save',kind:'post',draft:{...draft(text,'深秋'+id),tags:['虚构场景'],images:[
      {url:pictureUrl(pic),cover:true,alt:'封面'},
      {url:pictureUrl(pic2),cover:false,alt:'结尾 [1]'},
    ]}} as const;
    expect((await put(me.a,id,'*',data)).ok).toBeTrue();
    const canceled=await unwrap<PublishIntent>(await plan(me.a,id,1));
    const next=await unwrap<PublishIntent>(await plan(me.a,id,1));
    expect((await confirm(me.a,id,1,canceled.confirmation)).status).toBe(409);
    expect((await doc(me.b,id)).source).toBeNull();
    const receipt=await unwrap<Receipt>(await confirm(me.a,id,1,next.confirmation));
    const live=await getPostById(receipt.sourceId!);
    expect(live?.content).toEqual(articleMarkdown({...data.draft,images:[...data.draft.images],tags:['虚构场景']}));
    expect(live?.cover_url).toBe(pictureUrl(pic));
    expect((await photo(pic)).ok).toBeTrue();
    expect((await photo(pic2)).ok).toBeTrue();
    const original=await doc(me.b,id);
    expect(original.source?.draft?.tags).toContain('虚构场景');
    expect(original.changed).toBeFalse();
    expect(original.source?.url).toBe(receipt.url!);
    expect((await put(me.a,id,2,save('手机版本'))).ok).toBeTrue();
    const pending=await unwrap<PublishIntent>(await plan(me.a,id,3));
    expect(pending.effect).toBe('replace');
    expect(pending.priorUrl).toBe(receipt.url);
    const list=await unwrap<LibraryPage>(await library(request('documents?status=published','GET',me.b)));
    expect(list.items.find(i=>i.documentId===id)).toMatchObject({title:data.draft.title,changed:true});
    await updatePost(receipt.sourceId!,{content:'电脑版本',cover_url:''});
    expect((await photo(pic)).status).toBe(404);
    expect((await photo(pic2)).status).toBe(404);
    expect((await confirm(me.a,id,3,pending.confirmation)).status).toBe(412);
    const conflict=await doc(me.b,id);
    expect(conflict.conflict).toBeTrue();
    expect(conflict.source?.draft?.content).toBe('电脑版本');
    expect(conflict.draft.content).toBe('手机版本');
    expect((await put(me.b,uuid(),'*',{edit:'save',kind:'post',draft:conflict.draft})).ok).toBeTrue();
  });
  test('旧后台负号草稿转正并保留原有引用，连续替换不改永久链接或重复编号',async()=>{
    const slug='proof-'+uuid();
    const source=await createPost({title:'第一版',content:'第一段',slug,status:'draft',allow_comment:false},me.userId);
    expect(source).toBeLessThan(0);
    const id=await openSource(me.a,'post',source);
    const first=await unwrap<PublishIntent>(await plan(me.a,id,1));
    const receipt=await unwrap<Receipt>(await confirm(me.a,id,1,first.confirmation));
    expect(receipt.sourceId).toBeGreaterThan(0);
    expect((await doc(me.b,id)).source?.id).toBe(receipt.sourceId);
    expect((await put(me.b,id,2,{edit:'save',kind:'post',draft:draft('第二段','第二版')})).ok).toBeTrue();
    const second=await unwrap<PublishIntent>(await plan(me.b,id,3));
    const update=await unwrap<Receipt>(await confirm(me.b,id,3,second.confirmation));
    expect(update.url).toBe(receipt.url);
    expect(update.sourceId).toBe(receipt.sourceId);
    const result=await getPostById(receipt.sourceId!,null,true);
    expect(result).toMatchObject({title:'第二版',content:'第二段',allow_comment:false,slug});
  });
  test('过期和已改文稿的确认不可重用。两个获准设备仅一次能提交',async()=>{
    const id=uuid();
    expect((await put(me.a,id,'*',save('初稿'))).ok).toBeTrue();
    const first=await unwrap<PublishIntent>(await plan(me.a,id,1));
    await sql.unsafe(`update ${table('author_confirmations')} set expires_at=1 where device_id=$1`,[me.idA]);
    expect((await confirm(me.a,id,1,first.confirmation)).status).toBe(409);
    const other=await unwrap<PublishIntent>(await plan(me.a,id,1));
    expect((await put(me.b,id,1,save('新稿'))).ok).toBeTrue();
    expect((await confirm(me.a,id,1,other.confirmation)).status).toBe(412);
    const intents=await Promise.all([me.a,me.b].map(async token=>unwrap<PublishIntent>(await plan(token,id,2))));
    const results=await Promise.all([me.a,me.b].map((token,i)=>confirm(token,id,2,intents[i].confirmation)));
    expect(results.map(r=>r.status).sort()).toEqual([200,412]);
    expect((await doc(me.b,id)).revision).toBe(3);
  });
});
