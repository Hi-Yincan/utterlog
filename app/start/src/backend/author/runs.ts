import type { TransactionSql } from 'postgres';
import type { ReviewInput, ReviewPhase, ReviewProposal, RunSnapshot } from '../../../../shared/api/author';
import { table } from '../config';
import { sql } from '../db/client';
import { nowUnix } from '../db/helpers';
import { runnerOne, type QueryRunner } from '../db/runner';
import { AuthorError, digest, missing, reject, stale } from './domain';
import { copy, sourceOf } from './documents';
import { completion, failure, handoff, opening, type WireEvent } from './events';
import { propose, selectedProposal, selectRange, type Selection } from './review';
import { type Actor, authorized } from './sessions';

const ttl = 600;
const timeout = 30;
const running = ['running','pending','ready'];
type Run = {
  run_id: string; thread_id: string; parent_id: string | null; document_id: string; revision: number;
  request_hash: string; phase: ReviewPhase; selection: Selection; proposal_id: string | null;
  events: WireEvent[]; expires_at: number; created_at: number;
};
const fields = 'run_id,thread_id,parent_id,document_id,revision,request_hash,phase,selection,proposal_id,events,expires_at,created_at';
const scope = (actor: Actor) => [actor.site, actor.ownerId];
const matches = 'site=$1 and owner_id=$2';
function enabled(actor: Actor) {
  if (!actor.review || process.env.AUTHOR_REVIEW !== '1' || process.env.AUTHOR_WORKSPACE !== '1') missing();
}
function phaseOf(run: Run): ReviewPhase {
  if (run.phase === 'running' && Number(run.created_at) + timeout <= nowUnix()) return 'interrupted';
  if (running.includes(run.phase) && Number(run.expires_at) <= nowUnix()) return 'expired';
  return run.phase;
}
function byId(tx: QueryRunner, actor: Actor, id: string, lock = false) {
  return runnerOne<Run>(tx, `select ${fields} from ${table('author_runs')}
    where ${matches} and run_id=$3 and created_at>$4 ${lock ? 'for update' : ''}`,
    [...scope(actor),id,nowUnix()-86400]);
}
async function find(tx: QueryRunner, actor: Actor, id: string, lock = false) {
  enabled(actor);
  const run = await byId(tx, actor, id, lock);
  if (!run) missing();
  return run;
}

function snapshot(row: Run): RunSnapshot {
  const phase = phaseOf(row);
  const open = phase === 'pending' || phase === 'ready';
  return {
    runId: row.run_id, threadId: row.thread_id, parentRunId: row.parent_id,
    documentId: row.document_id, revision: row.revision, phase, cursor: row.events.length,
    proposalId: open ? row.proposal_id : null, interruptId: phase === 'pending' ? row.selection.interruptId : null,
    expiresAt: Number(row.expires_at), start: row.selection.start, end: row.selection.end,
  };
}

export async function getRun(actor: Actor, id: string) {
  const current = await find(sql, actor, id);
  const root = current.parent_id ? await find(sql, actor, current.parent_id) : current;
  const view = snapshot(root);
  if (running.includes(view.phase)) {
    const row = await copy(sql, actor, root.document_id);
    if (row.revision !== root.revision) {
      view.phase = 'stale';
      view.interruptId = null;
      view.proposalId = null;
    }
  }
  return view;
}

export async function recentRuns(actor: Actor, doc: string) {
  enabled(actor);
  const rows = await sql.unsafe<Run[]>(`select ${fields} from ${table('author_runs')}
    where ${matches} and document_id=$3 and parent_id is null and created_at>$4
    order by created_at desc,updated_at desc,run_id limit 10`, [...scope(actor),doc,nowUnix()-86400]);
  if (!rows.length) return [];
  const current = await copy(sql,actor,doc);
  return rows.map(row => snapshot(current.revision !== row.revision && running.includes(row.phase)
    ? { ...row, phase:'stale' } : row));
}

function withProposal(db: QueryRunner, actor: Actor, id: string, lock = false) {
  enabled(actor);
  return runnerOne<Run & {proposal:ReviewProposal | null}>(db,
    `select ${fields},proposal from ${table('author_runs')} where ${matches} and run_id=$3 ${lock?'for update':''}`,
    [...scope(actor),id]);
}

export async function getProposal(actor: Actor, id: string): Promise<ReviewProposal> {
  const row = await withProposal(sql,actor,id);
  if (!row) missing();
  if (phaseOf(row) === 'expired') reject(410, 'PROPOSAL_EXPIRED', '建议已过期');
  if (!row.proposal || !['pending','ready'].includes(row.phase)) reject(409, 'NOT_PENDING', '建议已处理');
  if ((await copy(sql,actor,row.document_id)).revision !== row.revision) stale();
  return row.proposal;
}

export async function replay(actor: Actor, id: string) {
  const row = await find(sql,actor,id);
  return row.events;
}

async function insertRun(tx: TransactionSql, actor: Actor, input: ReviewInput, hash: string, phase: ReviewPhase,
  selection: Selection, events: WireEvent[], parent?: Run) {
  const now = nowUnix();
  const result = await runnerOne<Run>(tx, `insert into ${table('author_runs')}
    (site,owner_id,run_id,thread_id,parent_id,document_id,revision,request_hash,phase,selection,events,created_at,expires_at,updated_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::text::jsonb,$11::text::jsonb,$12,$13,$12)
    on conflict do nothing returning ${fields}`,
    [...scope(actor),input.runId,input.threadId,parent?.run_id ?? null,selection.documentId,selection.revision,hash,phase,
      JSON.stringify(selection),JSON.stringify(events),now,parent?.expires_at ?? now+ttl]);
  if (!result) reject(409, 'RUN_EXISTS', '本轮编号或线程已使用，请读取已有进度');
  return result;
}

async function resume(tx: TransactionSql, actor: Actor, input: ReviewInput, hash: string) {
  const answer = input.resume?.[0];
  if (!answer) missing();
  const row = await runnerOne<Run>(
    tx,
    `select ${fields} from ${table('author_runs')}
    where ${matches} and thread_id=$3 and parent_id is null`,
    [...scope(actor), input.threadId],
  );
  if (!row || (input.parentRunId && input.parentRunId !== row.run_id)) missing();
  const doc = await copy(tx, actor, row.document_id, true);
  const root = await withProposal(tx, actor, row.run_id, true);
  if (!root) missing();
  if (phaseOf(root) === 'expired') reject(410, 'PROPOSAL_EXPIRED', '建议已过期');
  if (root.phase !== 'pending' || answer.interruptId !== root.selection.interruptId) {
    reject(409, 'INTERRUPT_CHANGED', '建议已被处理或待答项不匹配，请刷新');
  }
  if (doc.revision !== row.revision) stale();
  let proposal: ReviewProposal | null = null;
  if (answer.status === 'resolved' && answer.payload.choice === 'editor') {
    const { include } = answer.payload;
    if (!root.proposal?.applicable) reject(422, 'PROTECTED_SELECTION', '这条建议仅支持复制。');
    proposal = include ? selectedProposal(doc, root.selection, root.proposal, include) : root.proposal;
  }
  const phase = proposal ? 'ready' : 'declined';
  const ids = { runId: input.runId, threadId: input.threadId, parentRunId: root.run_id };
  const child = await insertRun(
    tx,
    actor,
    input,
    hash,
    phase,
    root.selection,
    handoff(ids, root.selection, phase, proposal?.id),
    root,
  );
  await tx.unsafe(
    `update ${table('author_runs')} set phase=$2,updated_at=$3,
    proposal_id=$4,proposal=$5::text::jsonb where run_id=$1`,
    [row.run_id, phase, nowUnix(), proposal?.id ?? root.proposal_id, proposal ? JSON.stringify(proposal) : null],
  );
  return child;
}

export async function startRun(actor: Actor, input: ReviewInput) {
  enabled(actor);
  const hash = digest(input);
  const result = await authorized(actor, async tx => {
    // Serialize run registration for one owner, including the rolling call limit.
    await tx.unsafe('select pg_advisory_xact_lock(hashtextextended($1,1))', [scope(actor).join('/')]);
    const existing = await byId(tx,actor,input.runId);
    if (existing) {
      if (existing.request_hash !== hash) reject(409, 'RUN_REUSED', '同一轮编号对应了不同输入');
      return { row: existing, execute:false };
    }
    if (input.resume?.length) return { row:await resume(tx,actor,input,hash), execute:false };
    const range = input.forwardedProps.selection;
    if (!range) missing();
    const usage = await runnerOne<{ n: number }>(tx, `select count(*)::int as n from ${table('author_runs')}
      where ${matches} and parent_id is null and created_at>$3`,[...scope(actor),nowUnix()-300]);
    if (Number(usage?.n) >= 30) reject(429, 'REVIEW_LIMIT', '校稿次数已用完，稍后重试或手动编辑');
    const doc = await copy(tx,actor,range.documentId,true);
    const source = await sourceOf(tx,actor,doc);
    if (source && (!source.draft || source.version !== doc.baseline)) stale();
    const selection = selectRange(doc,range);
    const events = opening({runId:input.runId,threadId:input.threadId},selection);
    return { row:await insertRun(tx,actor,input,hash,'running',selection,events), execute:true };
  });
  return {
    events: result.row.events,
    finish: result.execute ? () => complete(actor,result.row) : undefined,
  };
}

async function terminate(tx: QueryRunner, id: string, phase: 'stopped' | 'interrupted' | 'stale') {
  const result = await runnerOne<Run>(tx, `update ${table('author_runs')}
    set phase=$2, updated_at=$3, proposal=null,
        events=case when phase='running' then events || $4::text::jsonb else events end
    where run_id=$1 and phase in ('running','pending','ready') returning ${fields}`,
    [id,phase,nowUnix(),JSON.stringify([failure(phase)])]);
  return result;
}
async function complete(actor: Actor, initial: Run) {
  try {
    enabled(actor);
    const row = await copy(sql,actor,initial.document_id);
    const proposal = propose(row, initial.selection);
    return await authorized(actor, async tx => {
      enabled(actor);
      const current = await copy(tx,actor,row.document_id,true);
      const run = await find(tx,actor,initial.run_id,true);
      if (run.phase !== 'running') return run.events;
      if (phaseOf(run) !== 'running' || current.revision !== run.revision) {
        return (await terminate(tx,run.run_id, current.revision !== run.revision ? 'stale' : 'interrupted'))!.events;
      }
      const events = [...run.events,...completion({runId:run.run_id,threadId:run.thread_id},
        run.selection,proposal?.id ?? null,Number(run.expires_at))];
      await tx.unsafe(`update ${table('author_runs')} set phase=$2,proposal_id=$3,proposal=$4::text::jsonb,
        events=$5::text::jsonb,updated_at=$6 where run_id=$1`,
        [run.run_id,proposal ? 'pending' : 'unchanged',proposal?.id ?? null,proposal ? JSON.stringify(proposal) : null,
          JSON.stringify(events),nowUnix()]);
      return events;
    });
  } catch (error) {
    const phase = error instanceof AuthorError && error.status === 412 ? 'stale' : 'interrupted';
    const row = await terminate(sql,initial.run_id,phase);
    return row?.events || [...initial.events,failure(phase)];
  }
}

export async function stopRun(actor: Actor, id: string) {
  return authorized(actor, async tx => {
    const row = await find(tx,actor,id);
    const root = await find(tx,actor,row.parent_id ?? row.run_id,true);
    if (!running.includes(phaseOf(root))) return snapshot(root);
    return snapshot(await terminate(tx,root.run_id,'stopped') || root);
  });
}

// No automatic retry after a restart. The original run cannot be charged or executed again.
export async function recoverRuns(startup = false) {
  const now = nowUnix();
  const cutoff = startup || process.env.AUTHOR_REVIEW !== '1' ? now + 1 : now - timeout;
  await sql.unsafe(`update ${table('author_runs')} set phase='interrupted', updated_at=$1,
    events=events || $2::text::jsonb where phase='running' and created_at <= $3`,
    [now,JSON.stringify([failure('interrupted')]),cutoff]);
  await sql.unsafe(`update ${table('author_runs')} set phase='expired',proposal=null,updated_at=$1
    where phase in ('pending','ready') and (expires_at <= $1 or $2)`,[now,process.env.AUTHOR_REVIEW !== '1' || process.env.AUTHOR_WORKSPACE !== '1']);
  await sql.unsafe(`delete from ${table('author_runs')} where created_at <= $1`,[now-86400]);
}
