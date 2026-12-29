import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { composeReview } from '../../../../shared/review-selection';
import { maxReviewChanges, type AuthorDraft, type ReviewChange, type ReviewProposal, type ReviewRange } from '../../../../shared/api/author';
import { applyReview, reviewSource, reviewTextNode } from '../../../../shared/review';
import { table } from '../config';
import { runnerOne } from '../db/runner';
import { nowUnix } from '../db/helpers';
import { digest, invalid, missing, reject, stale } from './domain';
import type { Actor } from './sessions';
import type { DocumentRow } from './documents';

export type Selection = ReviewRange & { fingerprint: string; path: string | null; interruptId: string };
export type LastReview = { id: string; start: number; end: number; original: string; hash: string; revision: number };

export function selectRange(row: DocumentRow, range: ReviewRange): Selection {
  if (row.document_id !== range.documentId || row.revision !== range.revision) stale();
  const source = reviewSource(row.draft.content, row.revision, range.start, range.end);
  if (!source.ok) reject(422, 'SELECTION_INVALID', '请选择一段不超过 3,000 个字符的完整文字');
  return {
    ...range, path: reviewTextNode(row.draft.content, range),
    fingerprint: digest(source.value.original), interruptId: randomUUID(),
  };
}

function selected(row: DocumentRow, selection: Selection) {
  if (row.revision !== selection.revision || row.document_id !== selection.documentId) stale();
  const source = reviewSource(row.draft.content, row.revision, selection.start, selection.end);
  if (!source.ok || digest(source.value.original) !== selection.fingerprint ||
      reviewTextNode(row.draft.content, selection) !== selection.path) stale();
  return source.value;
}

// The worker accepts just an authorized excerpt. It has no client-supplied tools, network or write access.
const rules = [
  { pattern: /([的地得了])\1/gu, replacement: '$1', reason: '检查连续重复的助词' },
  { pattern: /([，。；：])\1+/gu, replacement: '$1', reason: '删除重复标点' },
  { pattern: /([\u4e00-\u9fff])[ \t]+([，。？！；：])/gu, replacement: '$1$2', reason: '去掉中文标点前的空格' },
  { pattern: /在经过([^，。\r\n]{1,22})之后/gu, replacement: '经过$1后', reason: '精简时间状语' },
  { pattern: /在目前这个阶段|在现阶段目前|目前为止现在/gu, replacement: '目前', reason: '精简重复表达' },
  { pattern: /(\p{Script=Han})([A-Za-z]{2,})/gu, replacement: '$1 $2', reason: '补齐中英文间的空格' },
  { pattern: /([A-Za-z]{2,})(\p{Script=Han})/gu, replacement: '$1 $2', reason: '补齐中英文间的空格' },
];
function proofread(original: string) {
  let replacement = original;
  const reasons = new Set<string>();
  for (const rule of rules) {
    const next = replacement.replace(rule.pattern, rule.replacement);
    if (next !== replacement) reasons.add(rule.reason);
    replacement = next;
  }
  return reasons.size ? { replacement, reason: Array.from(reasons).join('，') } : null;
}

// Coalesce overlapping rules (for example, two edits to the same English
// word) before assigning choice indexes. Adjacent occurrences stay independent.
export function suggestions(original: string) {
  const hits = rules
    .flatMap(({ pattern }) =>
      Array.from(original.matchAll(pattern), match => ({ start: match.index, end: match.index + match[0].length })),
    )
    .sort((a, b) => a.start - b.start);
  const spans: { start: number; end: number }[] = [];
  for (const hit of hits) {
    const last = spans.at(-1);
    if (last && hit.start < last.end) last.end = Math.max(last.end, hit.end);
    else spans.push(hit);
  }
  const changes: ReviewChange[] = [];
  for (const { start, end } of spans) {
    const fragment = reviewSource(original, 0, start, end);
    if (!fragment.ok) continue;
    const edit = proofread(fragment.value.original);
    if (edit) changes.push({ start, end, ...edit });
    if (changes.length > maxReviewChanges) break;
  }
  return { changes: changes.slice(0, maxReviewChanges), truncated: changes.length > maxReviewChanges };
}

function reasonFor(changes: ReviewChange[]) {
  return Array.from(new Set(changes.flatMap(c => c.reason.split('，')))).join('，');
}

export function propose(row: DocumentRow, selection: Selection): ReviewProposal | null {
  const source = selected(row, selection);
  const { changes, truncated } = suggestions(source.original);
  if (!changes.length) return null;
  const replacement = composeReview(source.original, changes);
  if (!replacement) return null;
  const check = applyReview(row.draft.content, row.revision, source, replacement);
  return {
    id: randomUUID(),
    original: source.original,
    replacement,
    reason: reasonFor(changes),
    changes,
    ...(truncated ? { truncated: true } : {}),
    applicable: check.ok,
  };
}

// Bind a partial handoff to a fresh proposal ID. A previously cached proposal
// for the full set must never authorize different text. No new text is accepted.
export function selectedProposal(row: DocumentRow, selection: Selection, proposal: ReviewProposal, include: number[]) {
  const all = proposal.changes;
  if (!all || !include.length || include.some((index, i) => !all[index] || (i > 0 && index <= include[i - 1]!))) invalid();
  const source = selected(row, selection);
  if (source.original !== proposal.original || composeReview(source.original, all) !== proposal.replacement) stale();
  const changes = include.map(index => all[index]!);
  const replacement = composeReview(source.original, changes);
  if (!proposal.applicable || !replacement || !applyReview(row.draft.content, row.revision, source, replacement).ok) {
    reject(422, 'PROTECTED_SELECTION', '这组改动会影响受保护内容，请重新选择。');
  }
  if (changes.length === all.length) return proposal;
  return { ...proposal, id: randomUUID(), changes, replacement, reason: reasonFor(changes) };
}

export async function revise(tx: TransactionSql, actor: Actor, row: DocumentRow, id: string,
  action: 'applyProposal' | 'undoProposal'): Promise<{ draft: AuthorDraft; undo: LastReview | null }> {
  const content = row.draft.content;
  if (action === 'undoProposal') {
    const undo = row.last_review;
    if (!undo || undo.id !== id || undo.revision !== row.revision || undo.hash !== digest(content)) stale();
    return { draft: { ...row.draft, content: content.slice(0, undo.start) + undo.original + content.slice(undo.end) }, undo: null };
  }
  if (!actor.review) missing();
  const result = await runnerOne<{ phase: string; proposal: ReviewProposal | null; selection: Selection; expires_at: number }>(tx,
    `select phase,proposal,selection,expires_at from ${table('author_runs')}
     where site=$1 and owner_id=$2 and document_id=$3 and proposal_id=$4 and parent_id is null for update`,
    [actor.site,actor.ownerId,row.document_id,id]);
  if (!result) missing();
  if (Number(result.expires_at) <= nowUnix()) reject(410, 'PROPOSAL_EXPIRED', '建议已过期，请重新检查');
  if (result.phase !== 'ready' || !result.proposal?.applicable) reject(409, 'NOT_APPROVED', '建议尚未确认或仅供复制');
  const source = selected(row, result.selection);
  if (source.original !== result.proposal.original) invalid();
  const applied = applyReview(content, row.revision, source, result.proposal.replacement);
  if (!applied.ok) stale();
  await tx.unsafe(`update ${table('author_runs')} set phase='applied', proposal=null, updated_at=$2 where proposal_id=$1`, [id, nowUnix()]);
  return {
    draft: { ...row.draft, content: applied.value.after },
    undo: { id, ...applied.value.inserted, original: source.original, hash: digest(applied.value.after), revision: row.revision + 1 },
  };
}
