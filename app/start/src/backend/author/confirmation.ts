import { randomUUID } from 'node:crypto';
import { table } from '../config';
import { nowUnix } from '../db/helpers';
import { runnerOne, type QueryRunner } from '../db/runner';
import { digest, reject, sha256 } from './domain';
import { denied } from './policy';
import type { Actor } from './sessions';

export function needDevice(actor:Actor) {
  if (!actor.deviceId || actor.channel==='admin') denied();
  return actor.deviceId;
}

// Store only a one-way reference and intent fingerprint. Opening a new confirmation on this
// device supersedes its previous one for this subject. Device revocation invalidates both.
export async function issueConfirmation(tx:QueryRunner,actor:Actor,subject:string,intent:unknown) {
  const device=needDevice(actor);
  const confirmation=randomUUID();
  const expiresAt=Math.min(nowUnix()+5*60,actor.expiresAt);
  await tx.unsafe(`insert into ${table('author_confirmations')} (device_id,subject,token_hash,intent_hash,expires_at)
    values ($1,$2,$3,$4,$5) on conflict(device_id,subject) do update
      set token_hash=excluded.token_hash,intent_hash=excluded.intent_hash,expires_at=excluded.expires_at`,
    [device,subject,sha256(confirmation),digest(intent),expiresAt]);
  return {confirmation,expiresAt};
}

export async function takeConfirmation(tx:QueryRunner,actor:Actor,subject:string,intent:unknown,token:string) {
  const confirmation=await runnerOne(tx,`delete from ${table('author_confirmations')}
    where device_id=$1 and subject=$2 and token_hash=$3 and intent_hash=$4
      and expires_at>extract(epoch from clock_timestamp()) returning subject`,
    [needDevice(actor),subject,sha256(token),digest(intent)]);
  if(!confirmation) reject(409,'CONFIRM_AGAIN','确认已过期或内容发生变化，请重新预览');
}
