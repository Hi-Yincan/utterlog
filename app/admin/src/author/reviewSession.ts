import type { ReviewProposal, ReviewRange, RunSnapshot } from '../../../shared/api/author';
import { composeReview } from '../../../shared/review-selection';
import { AuthorFailure, type AuthorClient } from './client';

export const busyMessage = '选段或工作副本已经变化。已保留输入，请在编辑器重新核对。';
function stale(): never {
  throw new AuthorFailure(412, 'STALE', busyMessage);
}
export function activeReview(task: RunSnapshot) {
  return task.phase === 'running' || task.phase === 'pending' || task.phase === 'ready';
}

type Anchor = ReviewRange & Pick<RunSnapshot, 'threadId' | 'runId'>;
export function checkReview(task: RunSnapshot, anchor: Anchor) {
  if (
    task.parentRunId !== null ||
    task.runId !== anchor.runId ||
    task.threadId !== anchor.threadId ||
    task.documentId !== anchor.documentId ||
    task.revision !== anchor.revision ||
    task.start !== anchor.start ||
    task.end !== anchor.end
  ) {
    stale();
  }
  return task;
}

// "查看上次校稿" discovers a task. "刷新进度" must stay with the one already
// open, even when another device starts a later run on this same revision.
export async function loadReview(
  client: Pick<AuthorClient, 'runs' | 'snapshot'>,
  documentId: string,
  current: RunSnapshot | null,
): Promise<RunSnapshot | undefined> {
  if (current && activeReview(current)) {
    if (current.documentId !== documentId) stale();
    return checkReview(await client.snapshot(current.runId), current);
  }
  const recent = await client.runs(documentId);
  const task = recent.find(activeReview) ?? recent[0];
  if (task && (task.documentId !== documentId || task.parentRunId !== null)) stale();
  return task;
}

export type Handoff = { choice: 'editor' | 'keep'; proposal: ReviewProposal; preview: string | null; partial: boolean };

export function checkSuggestion(task: RunSnapshot, proposal: ReviewProposal, text: string, answer?: Handoff) {
  if (
    proposal.id !== task.proposalId ||
    proposal.original !== text.slice(task.start, task.end) ||
    (proposal.changes && composeReview(proposal.original, proposal.changes) !== proposal.replacement)
  ) {
    stale();
  }
  if (!answer) return;
  const ready = task.phase === 'ready';
  const idChanged = proposal.id !== answer.proposal.id;
  if (
    (ready && answer.choice !== 'editor') ||
    idChanged !== (ready && answer.partial) ||
    proposal.original !== answer.proposal.original ||
    proposal.replacement !== (ready ? answer.preview : answer.proposal.replacement)
  ) {
    stale();
  }
}
