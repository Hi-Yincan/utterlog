import { pictureId } from '../../../../shared/api/pictures';
import type { TransactionSql } from 'postgres';
import { authorDraft, type AuthorDocument, type DocumentKind, type DocumentSource, type DocumentWrite, type AuthorDraft } from '../../../../shared/api/author';
import { table } from '../config';
import { sql } from '../db/client';
import { nowUnix } from '../db/helpers';
import { runnerOne, type QueryRunner } from '../db/runner';
import { invalid, missing, reject, stale } from './domain';
import type { Actor } from './sessions';
import { revise, type LastReview } from './review';
import { commitOnce } from './operations';
import { editable, readSource } from './sources';

export type DocumentRow = {
  document_id: string; kind: DocumentKind; revision: number; changed: boolean;
  post_id: number | null; moment_id: number | null; baseline: string | null;
  draft: AuthorDraft; updated_at: number; last_review: LastReview | null;
};
export const revisionTag = (id: string, revision: number) => `"${id}.r${revision}"`;
export function precondition(request: Request, create: boolean) {
  const expected = request.headers.get(create ? 'if-none-match' : 'if-match');
  if (!expected) reject(428, 'PRECONDITION_REQUIRED', '请先取得文稿版本');
  if (request.headers.has(create ? 'if-match' : 'if-none-match')) invalid();
  if (create !== (expected === '*')) stale();
  return expected;
}
export async function copy(tx: QueryRunner, actor: Actor, id: string, lock = false) {
  const row = await runnerOne<DocumentRow>(tx,
    `select document_id,kind,revision,post_id,moment_id,baseline,changed,draft,updated_at,last_review
      from ${table('author_documents')} where site=$1 and owner_id=$2 and document_id=$3 ${lock ? 'for update' : ''}`,
    [actor.site, actor.ownerId, id]);
  if (!row) missing();
  return row;
}

export async function sourceOf(tx: QueryRunner, actor: Actor, row: DocumentRow, lock = false): Promise<DocumentSource | null> {
  const sourceId = row.post_id ?? row.moment_id;
  if (sourceId !== null) return readSource(tx, actor, row.kind, sourceId, lock);
  if (row.baseline === null) return null;
  return { id: 0, status: 'removed', version: '', updatedAt: 0, draft: null, url: null };
}

export async function readDocument(actor: Actor, id: string): Promise<AuthorDocument> {
  const row = await copy(sql, actor, id);
  const source = await sourceOf(sql, actor, row);
  return {
    documentId: id, kind: row.kind, revision: row.revision, changed: row.changed,
    updatedAt: Number(row.updated_at), draft: row.draft, source, undoProposalId: row.last_review?.id ?? null,
    conflict: !!source && (source.version !== row.baseline || !source.draft),
  };
}
function validateDraft(kind: DocumentKind, draft: AuthorDraft) {
  if (kind === 'moment' && (draft.title || draft.tags.length || draft.categoryIds.length || draft.images.some(i => i.cover))) invalid();
  if (draft.images.filter(i => i.cover).length > 1) invalid();
  for (const { url } of draft.images) {
    if (/[\s<>"\\]/.test(url) || !(pictureId(url) || url.startsWith('/uploads/') || /^https?:\/\/[^/]+\/.+/i.test(url))) invalid();
    const src = URL.parse(url, 'https://example.invalid');
    if (!src || src.username || src.password) invalid();
  }
}

async function create(tx: TransactionSql, actor: Actor, id: string, input: DocumentWrite) {
  if (input.edit !== 'open' && input.edit !== 'save') invalid();
  const source = input.edit === 'open' ? await readSource(tx, actor, input.kind, input.sourceId, true) : null;
  const draft = input.edit === 'save' ? input.draft : editable(source!);
  validateDraft(input.kind, draft);
  const row = await runnerOne(tx, `insert into ${table('author_documents')}
      (site,owner_id,document_id,kind,post_id,moment_id,baseline,changed,draft,updated_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9::text::jsonb,$10) on conflict do nothing returning revision`,
    [actor.site, actor.ownerId, id, input.kind, input.kind === 'post' ? source?.id ?? null : null,
      input.kind === 'moment' ? source?.id ?? null : null, source?.version ?? null, !source,
      JSON.stringify(draft), nowUnix()]);
  if (row) return { documentId: id, revision: 1 };
  if (source) {
    const current = await runnerOne<{ document_id: string; revision: number }>(tx,
      `select document_id,revision from ${table('author_documents')}
        where site=$1 and owner_id=$2 and ${input.kind === 'post' ? 'post_id' : 'moment_id'}=$3`,
      [actor.site, actor.ownerId, source.id]);
    if (current && id !== current.document_id) return { documentId: current.document_id, revision: current.revision };
  }
  return stale();
}

export async function writeDocument(actor: Actor, id: string, expected: string, key: string, input: DocumentWrite) {
  return commitOnce(actor, key, { id, expected, input }, async tx => {
    const action = input.edit;
    if (expected === '*') return { action, ...await create(tx, actor, id, input) };
    if (action === 'open') invalid();
    const row = await copy(tx, actor, id, true);
    if (revisionTag(id, row.revision) !== expected) stale();
    const source = await sourceOf(tx, actor, row, true);
    let draft: AuthorDraft;
    let baseline = row.baseline;
    let undo: LastReview | null = null;
    if (input.edit === 'reload') {
      if (!source || input.baseline !== source.version) stale();
      draft = editable(source);
      baseline = source.version;
    } else {
      if (source && (source.version !== row.baseline || !source.draft)) stale();
      if (input.edit === 'save') {
        if (input.kind !== row.kind) invalid();
        draft = input.draft;
      } else {
        ({ draft, undo } = await revise(tx, actor, row, input.proposalId, input.edit));
      }
    }
    validateDraft(row.kind, draft);
    const next = await runnerOne<{ revision: number }>(tx, `update ${table('author_documents')}
        set draft=$4::text::jsonb, revision=revision+1, changed=$5, updated_at=$6, baseline=$7, last_review=$9::text::jsonb
        where site=$1 and owner_id=$2 and document_id=$3 and revision=$8 returning revision`,
      [actor.site, actor.ownerId, id, JSON.stringify(authorDraft.parse(draft)), action !== 'reload', nowUnix(), baseline, row.revision, undo ? JSON.stringify(undo) : null]);
    if (!next) stale();
    return { action, documentId: id, revision: next.revision };
  });
}
