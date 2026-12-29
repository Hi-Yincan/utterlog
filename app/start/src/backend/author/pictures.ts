import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { mediaQuery, type AuthorMedia, type MediaPage, type AuthorDraft, type DocumentKind } from '../../../../shared/api/author';
import { articleMarkdown, imageTypes, maxImageBytes, pictureId, pictureRoot, pictureUrl } from '../../../../shared/api/pictures';
import { config, table } from '../config';
import { sql } from '../db/client';
import { nowUnix, one } from '../db/helpers';
import { runnerOne, type QueryRunner } from '../db/runner';
import { siteTimeZone } from '../services/options';
import { visiblePost } from '../services/publication';
import { invalid, missing, parse, reject } from './domain';
import { authorized, type Actor } from './sessions';

const maxStoredBytes=4*1024*1024;
// Plain PostgreSQL backups hex-encode bytea. Keep headroom for uploads and
// the rest of the site under the existing 256 MiB restore limit.
export function mediaAllowance(){
  const mib=Number(process.env.AUTHOR_MEDIA_MIB || 32);
  return mib>0 && Number.isSafeInteger(mib) && Number.isSafeInteger(mib*1024*1024)?mib*1024*1024:0;
}
const pageSize=24;
type Picture={id:string;width:number;height:number;size:number;created_at:string};
function metadata(row:Picture):AuthorMedia {
  return {
    id:row.id,url:pictureUrl(row.id),title:'相册图片',width:row.width,height:row.height,
    size:row.size,createdAt:Number(row.created_at),origin:'author',
  };
}

let converting=0;
export async function preparePhoto(bytes:Uint8Array,type:string) {
  const heic=['image/heic','image/heif'].includes(type);
  if (!imageTypes.some(t=>t===type) || !bytes.length) reject(415,'PHOTO_TYPE','请选择 JPEG、PNG、WebP 或 HEIC 照片');
  if (bytes.length>maxImageBytes) reject(413,'PHOTO_SIZE','单张图片不能超过 16 MB');
  if (converting>=2) reject(429,'PHOTO_BUSY','另有照片正在处理，请稍后重试');
  converting++;
  try {
    const input=sharp(bytes,{limitInputPixels:50_000_000,failOn:'error',sequentialRead:true});
    const info=await input.metadata();
    if (!['jpeg','png','webp','heif'].includes(info.format) || (info.pages??1)>1 ||
        (info.format==='heif' ? !heic : type!=='image/'+info.format)) {
      reject(415,'PHOTO_TYPE','请使用单张静态照片，文件格式需与扩展名相符');
    }
    // Decoding and re-encoding without keepMetadata strips EXIF (including GPS), XMP and thumbnails.
    const result=await input.rotate().resize(2560,2560,{fit:'inside',withoutEnlargement:true})
      .webp({quality:86}).timeout({seconds:15}).toBuffer({resolveWithObject:true});
    if (result.data.length>maxStoredBytes) reject(413,'PHOTO_SIZE','处理后的图片仍然过大，请选用较小版本');
    return result;
  } catch (err) {
    if (err instanceof Error && 'status' in err) throw err;
    reject(415,'PHOTO_DECODE',heic?'此设备的 HEIC 照片暂时无法转换，请改用 JPEG':'图片无法读取或超过 5000 万像素，请转换后重试');
  } finally {converting--;}
}

export async function putPicture(actor:Actor,id:string,bytes:Uint8Array,type:string) {
  const hash=createHash('sha256').update(bytes).digest('hex');
  const {data,info}=await preparePhoto(bytes,type);
  return authorized(actor,async tx=>{
    await tx.unsafe('select pg_advisory_xact_lock(hashtextextended($1,0))',['author:pictures:'+actor.site+':'+actor.ownerId]);
    const previous=await runnerOne<Picture & {source_hash:string}>(tx,
      `select id,width,height,size,created_at,source_hash from ${table('author_pictures')} where id=$1 and site=$2 and owner_id=$3`,
      [id,actor.site,actor.ownerId]);
    if (previous) {
      if (previous.source_hash!==hash) reject(409,'DIFFERENT_IMAGE','此编号已绑定另一张图片，请重新选择');
      return metadata(previous);
    }
    const usage=await runnerOne<{used:string}>(tx,`select coalesce(sum(size),0) as used from ${table('author_pictures')}
      where site=$1 and owner_id=$2`,[actor.site,actor.ownerId]);
    if (Number(usage?.used||0)+data.length>mediaAllowance()) {
      reject(409,'MEDIA_LIMIT','作者图片空间不足，请先使用媒体库已有图片，或核对服务器存储配置');
    }
    const row=await runnerOne<Picture>(tx,`insert into ${table('author_pictures')}
      (id,site,owner_id,source_hash,width,height,data,size,created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      returning id,width,height,size,created_at`,
      [id,actor.site,actor.ownerId,hash,info.width,info.height,data,data.length,nowUnix()]);
    return metadata(row!);
  });
}

export async function privatePicture(actor:Actor,id:string) {
  const picture=await one<{data:Buffer}>(`select data from ${table('author_pictures')} where id=$1 and site=$2 and owner_id=$3`,
    [id,actor.site,actor.ownerId]);
  if (!picture) missing();
  return picture.data;
}

// The public address remains stable when the workspace UI is turned off. A UUID alone is
// never a grant. A published link and a current, visible source must both still exist.
export async function publicPicture(id:string) {
  const zone=await siteTimeZone();
  const origin=URL.parse(config.appUrl)?.origin;
  if (!origin) return null;
  const picture=await one<{data:Buffer}>(`select a.data from ${table('author_pictures')} a
    where a.id=$1 and a.site=$2 and exists(
      select 1 from ${table('author_picture_refs')} x join ${table('author_documents')} d on d.document_id=x.document_id
      left join ${table('posts')} p on p.id=d.post_id and p.author_id=a.owner_id
      left join ${table('moments')} m on m.id=d.moment_id and m.author_id=a.owner_id
      where x.picture_id=a.id and d.site=a.site and d.owner_id=a.owner_id and (
        (p.type='post' and ${visiblePost(3)} and (p.cover_url=$4 or strpos(coalesce(p.content,''),$4)>0))
        or (m.visibility='public' and $4=any(m.images))
      )
    )`,[id,origin,zone,pictureUrl(id)]);
  return picture?.data ?? null;
}

export async function pictures(actor:Actor,search:URLSearchParams):Promise<MediaPage> {
  const {page}=parse(mediaQuery,Object.fromEntries(search));
  type Existing=Picture & {url:string|null;title:string|null};
  // Only the site's existing, local image library. No arbitrary remote URL fetching, GPS or filenames.
  const rows=await sql.unsafe<Existing[]>(`select * from (
      select id::text,width,height,size,created_at,null::text as url,null::text as title
        from ${table('author_pictures')} where site=$1 and owner_id=$2
      union all
      select 'library-'||id::text,0,0,size,created_at,url,name from ${table('media')}
        where driver='local' and mime_type in ('image/jpeg','image/png','image/webp','image/avif','image/gif')
          and url like '/uploads/%' and length(url)<=1024 and url!~'[[:cntrl:][:space:]<>"?#]' and strpos(url,'..')=0
    ) a order by created_at desc,id limit $3 offset $4`,[actor.site,actor.ownerId,pageSize+1,(page-1)*pageSize]);
  return {items:rows.slice(0,pageSize).map(row=>row.url ? {
    ...metadata(row),url:row.url,origin:'library' as const,title:(row.title||'站点图片').replace(/[\p{Cc}]/gu,' '),size:Number(row.size),
  } : metadata(row)),more:rows.length>pageSize};
}

// Do not make pasted links, quoted examples or text inside a code block into public grants.
// A gallery selection is explicit. Inline Markdown images are counted in the final preview.
export function linkedPictures(kind:DocumentKind,draft:AuthorDraft) {
  const ids=new Set<string>();
  function add(url:string) {
    const id=pictureId(url);
    if (id) ids.add(id);
    else if (url.includes(pictureRoot) || url.startsWith('blob:') || url.startsWith('file:')) {
      reject(409,'PHOTO_REFERENCE','请重新选择尚未准备好的图片');
    }
  }
  for(const image of draft.images) add(image.url);
  if(kind==='post' && (draft.content.includes(pictureRoot) || /\b(blob|file):/.test(draft.content))) {
    const tree=fromMarkdown(draft.content);
    const queue=tree.children.slice().reverse();
    while (queue.length) {
      const node=queue.pop()!;
      if (node.type==='image') add(node.url);
      if ('children' in node) for (const child of node.children) queue.push(child);
    }
  }
  if (ids.size>20) reject(409,'PHOTO_LIMIT','每篇稿件最多关联 20 张作者图片');
  if (kind==='post' && articleMarkdown(draft).length>400_000) reject(409,'CONTENT_SIZE','正文与图片引用合计超出长度限制');
  return [...ids].sort();
}

export async function checkPictures(tx:QueryRunner,actor:Actor,ids:string[]) {
  if (!ids.length) return;
  const found=await tx.unsafe(`select id from ${table('author_pictures')} where owner_id=$1 and site=$2 and id=any($3::uuid[]) for share`,
    [actor.ownerId,actor.site,ids]);
  if(found.length!==ids.length) reject(409,'PHOTO_MISSING','有图片没有上传成功或已失效，请重新选择');
}

export async function linkPictures(tx:QueryRunner,documentId:string,ids:string[]) {
  await tx.unsafe(`delete from ${table('author_picture_refs')} where document_id=$1`,[documentId]);
  if(ids.length) await tx.unsafe(`insert into ${table('author_picture_refs')}(document_id,picture_id)
    select $1,picture from unnest($2::uuid[]) picture`,[documentId,ids]);
}
