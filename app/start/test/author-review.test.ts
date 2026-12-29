import { expect, test } from 'bun:test';
import { checkReview, checkSuggestion, loadReview } from '../../admin/src/author/reviewSession';
import type { ReviewProposal, RunSnapshot } from '../../shared/api/author';

const documentId = crypto.randomUUID();
const id = () => crypto.randomUUID();
const task = (): RunSnapshot => ({
  documentId,
  runId: id(),
  threadId: id(),
  parentRunId: null,
  interruptId: id(),
  proposalId: id(),
  start: 2,
  end: 7,
  revision: 3,
  phase: 'pending',
  expiresAt: 123456,
  cursor: 5,
});

test('查看上次校稿会寻找待决项，刷新时只读取当前任务，终止后也不自动切换', async () => {
  const first = task();
  const second = { ...task(), start: 7, end: 12 };
  const ended = { ...first, interruptId: null, proposalId: null, phase: 'stopped' as const };
  const calls: string[] = [];
  const client = {
    runs: async (doc: string) => {
      calls.push(doc);
      return [ended, second];
    },
    snapshot: async (run: string) => {
      calls.push(run);
      return ended;
    },
  };
  expect(await loadReview(client, documentId, null)).toEqual(second);
  expect(await loadReview(client, documentId, first)).toEqual(ended);
  expect(calls).toEqual([documentId, first.runId]);
  expect(await loadReview({ ...client, runs: async () => [] }, documentId, null)).toBeUndefined();
  await expect(loadReview(client, id(), first)).rejects.toMatchObject({ status: 412 });
});

test('重复句、跨文稿、不同版本或子任务的快照不能替换当前选段', async () => {
  const first = task();
  for (const other of [
    { start: 7, end: 12 },
    { documentId: id() },
    { runId: id() },
    { threadId: id() },
    { revision: 4 },
    { parentRunId: id() },
  ]) {
    const wrong = { ...first, ...other };
    expect(() => checkReview(wrong, first)).toThrow();
    const client = { runs: async () => [first], snapshot: async () => wrong };
    await expect(loadReview(client, documentId, first)).rejects.toMatchObject({ status: 412 });
  }
});

test('部分建议只能带回新编号和当前预览，不能悄悄采纳其他改动', () => {
  const first = task();
  const text = '前文的的花。。的的花。。';
  const original: ReviewProposal = {
    original: '的的花。。',
    replacement: '的花。',
    id: first.proposalId!,
    reason: '重复',
    applicable: true,
    changes: [
      { start: 0, end: 2, replacement: '的', reason: '重复词' },
      { start: 3, end: 5, replacement: '。', reason: '重复标点' },
    ],
  };
  const ready = { ...first, phase: 'ready' as const, proposalId: id(), interruptId: null };
  const answer = { choice: 'editor' as const, proposal: original, preview: '的的花。', partial: true };
  const accepted = { ...original, id: ready.proposalId, replacement: answer.preview, changes: original.changes!.slice(1) };
  checkSuggestion(first, original, text);
  checkSuggestion(ready, accepted, text, answer);
  expect(() => checkSuggestion(ready, { ...original, id: ready.proposalId }, text, answer)).toThrow();
  expect(() => checkSuggestion(ready, accepted, text, { ...answer, choice: 'keep' })).toThrow();
  expect(() => checkSuggestion(ready, { ...accepted, changes: original.changes! }, text, answer)).toThrow();
  expect(() => checkSuggestion(ready, accepted, '新文。', answer)).toThrow();
  const old = { ...ready, proposalId: first.proposalId };
  expect(() => checkSuggestion(old, { ...accepted, id: original.id }, text, answer)).toThrow();
  checkSuggestion(old, original, text, { ...answer, partial: false, preview: original.replacement });
});
