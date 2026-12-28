import { keywordInput, readingPath, titleLength, type KeywordHit } from '../../../../shared/api/keyword';
import { table } from '../config';
import { sql } from '../db/client';
import type { QueryRunner } from '../db/runner';
import { siteTimeZone } from './options';
import { visiblePost } from './publication';

export const publicToolsEnabled = () => process.env.PUBLIC_WEBMCP === '1';

export function keywordParams(params:URLSearchParams) {
  if ([...params.keys()].some(k=>!['q','limit'].includes(k) || params.getAll(k).length!==1)) return null;
  const raw=params.get('limit');
  if (raw!==null && !/^[1-9]\d?$/.test(raw)) return null;
  return keywordInput({q:params.get('q'),limit:raw===null?undefined:Number(raw)});
}

// A single literal match, no wildcards, no embeddings, no fallback to a privileged search.
export async function lookupPublic(input:unknown, signal?:AbortSignal, db:QueryRunner=sql):Promise<KeywordHit[]> {
  const query=keywordInput(input);
  if (!query) throw new TypeError('Invalid keyword input');
  const tz=await siteTimeZone();
  signal?.throwIfAborted();
  const rows=await db.unsafe<{id:number;title:string;slug:string}[]>(`select p.id,p.title,p.slug
    from ${table('posts')} p
    where p.type='post' and ${visiblePost(2)}
      and (strpos(lower(p.title),lower($1))>0 or strpos(lower(coalesce(p.content,'')),lower($1))>0)
    order by p.published_at desc nulls last,p.id desc limit $3`,
    [query.q,tz,query.limit+5]).signal(signal??null);
  const results:KeywordHit[]=[];
  for (const row of rows) {
    const path=readingPath(row.slug);
    const title=Array.from(row.title.replace(/[\p{Cc}\p{Bidi_Control}]/gu,' ').trim()).slice(0,titleLength).join('');
    if (!path || !title) continue;
    results.push({ref:'public-'+row.id,title,path});
    if (results.length===query.limit) break;
  }
  return results;
}
