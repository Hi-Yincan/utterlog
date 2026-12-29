import type { TransactionSql } from 'postgres';
import { publishIntent, type AuthorDraft, type AuthorDocument, type Categories } from '../../../../shared/api/author';
import { articleMarkdown } from '../../../../shared/api/pictures';
import { table } from '../config';
import { sql } from '../db/client';
import { many, nowUnix } from '../db/helpers';
import { runnerOne } from '../db/runner';
import { saveMomentIn } from '../services/moments';
import { contentWordCount, createPostIn, formatWallClockInTimeZone, normalizePostInput, preparePostWrite,
  syncPostsSequence, updatePostIn } from '../services/posts';
import { simpleSlug } from '../services/record-values';
import { issueConfirmation, needDevice, takeConfirmation } from './confirmation';
import { copy, revisionTag, type DocumentRow } from './documents';
import { digest, reject, stale } from './domain';
import { commitOnce } from './operations';
import { checkPictures, linkedPictures, linkPictures } from './pictures';
import { authorized, type Actor } from './sessions';
import { editable, linkSettings, readSource } from './sources';

export async function categoryChoices():Promise<Categories> {
  return Array.from(await many<{id:number;name:string}>(
    `select id,name from ${table('metas')} where type='category' order by order_num asc,name,id`));
}

function checkDraft(draft:AuthorDraft,kind:AuthorDocument['kind']) {
  if (!draft.content.trim()) reject(409,'EMPTY_DOCUMENT','请先写一点正文');
  if (kind==='post' && !draft.title.trim()) reject(409,'EMPTY_TITLE','发布文章前请补充标题');
  if (new Set(draft.categoryIds).size!==draft.categoryIds.length) reject(409,'CATEGORY_REPEATED','请移除重复分类');
  if (draft.images.some(image=>image.url.startsWith('http://'))) reject(409,'INSECURE_IMAGE','请用 HTTPS 图片或重新选择照片');
}

async function inspect(tx:TransactionSql,actor:Actor,id:string,etag:string,lock:boolean) {
  needDevice(actor);
  const row=await copy(tx,actor,id,lock);
  if (revisionTag(id,row.revision)!==etag) stale();
  checkDraft(row.draft,row.kind);
  const settings=await linkSettings(tx);
  const sourceId=row.post_id??row.moment_id;
  if (sourceId===null && row.baseline!==null) stale();
  const source=sourceId===null ? null : await readSource(tx,actor,row.kind,sourceId,lock,settings);
  if (source) {
    editable(source);
    if (source.version!==row.baseline) stale();
    if (source.status==='published' && !row.changed) reject(409,'NO_CHANGES','已是公开版本，没有待发布的修改');
  }
  const pics=linkedPictures(row.kind,row.draft);
  await checkPictures(tx,actor,pics);
  const terms=row.draft.categoryIds;
  const categories=terms.length ? await tx.unsafe<{id:number;name:string;slug:string}[]>(`select id,name,slug
      from ${table('metas')} where type='category' and id=any($1::int[]) order by id ${lock?'for share':''}`,[terms]) : [];
  if(categories.length!==terms.length) reject(409,'CATEGORY_CHANGED','分类已变更，请重新选择');
  const plan={
    documentId:id,revision:row.revision,site:actor.site,kind:row.kind,visibility:'public' as const,
    effect:source?.status==='published'?'replace' as const:'publish' as const,
    priorUrl:source?.url??null,originalUpdatedAt:source?.updatedAt??null,
    title: row.kind==='post' ? row.draft.title : Array.from(row.draft.content.trim()).slice(0,72).join(''),
    cover:row.draft.images.find(i=>i.cover)?.url??null,
    photos:new Set([...pics.map(id=>'/api/v1/pictures/'+id),...row.draft.images.map(i=>i.url)]).size,
  };
  // Also bind fields not displayed verbatim in the compact confirmation sheet.
  const intent={plan,settings,sourceId,version:row.baseline,draft:digest(row.draft),categories,pics};
  return {row,plan,intent,settings,pics};
}

export async function previewPublication(actor:Actor,id:string,expected:string) {
  const {result,draft}=await authorized(actor,async tx=>{
    const {plan,intent,row}=await inspect(tx,actor,id,expected,false);
    const challenge=await issueConfirmation(tx,actor,'publish:'+id,intent);
    return {result:{...plan,...challenge},draft:row.draft};
  });
  // Rendering never holds a transaction open. The snapshot and the challenge
  // refer to the same immutable revision. A later edit invalidates confirmation.
  if(actor.channel==='native'){
    const {readerBlocks}=await import('./reader');
    return publishIntent.parse({...result,reader:readerBlocks(result.kind,draft)});
  }
  return publishIntent.parse(result);
}

async function writeArticle(tx:TransactionSql,actor:Actor,row:DocumentRow,zone:string) {
  const {draft,post_id}=row;
  const schema=await preparePostWrite(post_id!==null && post_id<0,tx);
  const content=articleMarkdown(draft);
  const values={
    title:draft.title,content,category_ids:draft.categoryIds,tag_names:draft.tags,
    cover_url:draft.images.find(i=>i.cover)?.url||'',status:'publish',type:'post',
  };
  const now=formatWallClockInTimeZone(new Date(),zone);
  if(post_id===null) {
    const base=simpleSlug(draft.title);
    const taken=await runnerOne(tx,`select id from ${table('posts')} where slug=$1`,[base]);
    const slug=taken ? base+'-'+row.document_id.slice(0,8) : base;
    return createPostIn(tx,schema.columns,normalizePostInput({...values,slug,published_at:now},true),actor.ownerId);
  }
  // Leave the slug, curated excerpt, publication time, SEO, discussion and extension data intact.
  // Old vectors and suggested questions must not be re-used for the revised text.
  return (await updatePostIn(tx,schema,post_id,{...values,word_count:contentWordCount(content),embedding:null,ai_questions:null},
    actor.ownerId,now)).id;
}

export async function publishDocument(actor:Actor,id:string,expected:string,key:string,confirmation:string) {
  needDevice(actor);
  let newPost=false;
  const result=await commitOnce(actor,key,{action:'publish',id,expected,confirmation},async tx=>{
    // Same lock order as desktop creation and promotion of a legacy negative draft number.
    const hint=await runnerOne<{kind:string;post_id:number|null}>(tx,
      `select kind,post_id from ${table('author_documents')} where site=$1 and owner_id=$2 and document_id=$3`,
      [actor.site,actor.ownerId,id]);
    if(hint?.kind==='post' && (hint.post_id??0)<=0) {
      await tx.unsafe('select pg_advisory_xact_lock(hashtext($1))',['utterlog:post-id']);
    }
    const {row,intent,settings,pics}=await inspect(tx,actor,id,expected,true);
    await takeConfirmation(tx,actor,'publish:'+id,intent,confirmation);
    const {draft,kind}=row;
    const sourceId=kind==='post' ? await writeArticle(tx,actor,row,settings.zone)
      : await saveMomentIn(tx,row.moment_id,{content:draft.content,images:draft.images.map(i=>i.url),visibility:'public'},
        actor.ownerId,draft.images.map(i=>i.alt));
    const live=await readSource(tx,actor,kind,sourceId,false,settings);
    if(live.status!=='published' || !live.url || !live.draft) reject(409,'NOT_PUBLIC','无法核对公开版本，请使用完整后台');
    const next=await runnerOne<{revision:number}>(tx,`update ${table('author_documents')} set
      revision=revision+1,post_id=$4,moment_id=$5,baseline=$6,changed=false,last_review=null,updated_at=$7
      where site=$1 and owner_id=$2 and document_id=$3 and revision=$8 returning revision`,
      [actor.site,actor.ownerId,id,kind==='post'?sourceId:null,kind==='moment'?sourceId:null,live.version,nowUnix(),row.revision]);
    if (!next) stale();
    await linkPictures(tx,id,pics);
    newPost=kind==='post' && row.post_id!==sourceId;
    return {action:'publish',documentId:id,revision:next.revision,sourceId,url:live.url};
  });
  if (newPost) await syncPostsSequence();
  return result;
}
