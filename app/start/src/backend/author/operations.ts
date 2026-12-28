import type { TransactionSql } from 'postgres';
import { operationReceipt, type OperationState, type Receipt } from '../../../../shared/api/author';
import { table } from '../config';
import { nowUnix, one } from '../db/helpers';
import { runnerOne } from '../db/runner';
import { digest, reject, uuid } from './domain';
import { type Actor, authorized } from './sessions';

export function operationKey(request: Request) {
  return uuid(request.headers.get('idempotency-key'));
}

export async function operation(actor: Actor, key: string): Promise<OperationState> {
  const row = await one<{ result: Receipt }>(
    `select result from ${table('author_receipts')} where site=$1 and owner_id=$2 and operation_key=$3`,
    [actor.site, actor.ownerId, uuid(key)]);
  return row ? { state: 'committed', receipt: operationReceipt.parse(row.result) } : { state: 'unknown' };
}

// No request body, content, confirmation secret or personal details in a receipt. The key is not
// scoped to an action: using a save key for a different write must be rejected rather than replayed.
export async function commitOnce(actor: Actor, key: string, request: unknown,
  write: (tx: TransactionSql) => Promise<Omit<Receipt, 'operationKey'>>) {
  const operationKey = uuid(key);
  const requestHash = digest(request);
  const identity = [actor.site, actor.ownerId, operationKey];
  return authorized(actor, async tx => {
    await tx.unsafe('select pg_advisory_xact_lock(hashtextextended($1,0))', [identity.join('|')]);
    const previous = await runnerOne<{ result: Receipt; request_hash: string }>(tx,
      `select result,request_hash from ${table('author_receipts')} where site=$1 and owner_id=$2 and operation_key=$3`, identity);
    if (previous) {
      if (previous.request_hash !== requestHash) reject(409, 'KEY_REUSED', '该操作编号已经用于不同的内容');
      return { receipt: operationReceipt.parse(previous.result), replay: true };
    }
    const receipt = operationReceipt.parse({ ...await write(tx), operationKey });
    await tx.unsafe(`insert into ${table('author_receipts')}
      (site,owner_id,operation_key,request_hash,result,created_at) values ($1,$2,$3,$4,$5::text::jsonb,$6)`,
      [...identity, requestHash, JSON.stringify(receipt), nowUnix()]);
    return { receipt, replay: false };
  });
}
