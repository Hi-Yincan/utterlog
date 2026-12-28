import { workspaceVersion } from '../../../../shared/api/articles';
import { table } from '../config';
import { runnerOne, type QueryRunner } from '../db/runner';
import { nowUnix } from '../db/helpers';
import { missing, parse, stale } from './domain';
import { authorSettings } from './policy';
import { readSource } from './sources';

// Called only by an explicit legacy editor save with a bound copy. A regular desktop save
// has no link, so any open copy continues to detect the changed published baseline.
export async function checkAdminLink(tx: QueryRunner, ownerId: number, initial: number | null, raw: unknown) {
  if (raw === undefined) return null;
  const { site, enabled } = authorSettings();
  if (!ownerId || !site || !enabled) missing();
  const actor = { ownerId, site:site.origin };
  const binding = parse(workspaceVersion,raw);
  const ids = [actor.site,ownerId,binding.documentId];
  const current = await runnerOne<{ revision:number; post_id:number | null; baseline:string | null }>(tx,
    `select revision,post_id,baseline from ${table('author_documents')}
      where site=$1 and owner_id=$2 and document_id=$3 and kind='post' for update`,ids);
  if (!current) missing();
  if (binding.revision !== current.revision || initial !== current.post_id) stale();
  if (initial !== null) {
    const live = await readSource(tx,actor,'post',initial,true);
    if (current.baseline !== live.version || live.status === 'restricted') stale();
  } else if (current.baseline !== null) stale();
  return async (newId: number) => {
    const next = await readSource(tx,actor,'post',newId);
    await tx.unsafe(`update ${table('author_documents')} set revision=revision+1,changed=false,
      post_id=$4, baseline=$5, updated_at=$6, last_review=null,
      draft=coalesce($7::text::jsonb,draft)
      where site=$1 and owner_id=$2 and document_id=$3`,
      [...ids,newId,next.version,nowUnix(),next.draft ? JSON.stringify(next.draft) : null]);
  };
}
