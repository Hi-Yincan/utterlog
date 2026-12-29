import { useEffect, useRef, useState, type RefObject } from 'react';
import { Check, ChevronRight, ScanText, Square, Undo2, X } from 'lucide-react';
import type { AuthorDocument, ReviewInput, ReviewProposal, RunSnapshot } from '../../../shared/api/author';
import {
  reviewFragments,
  editorSelection,
  editorOffset,
  type ReviewSource,
  type TextRange,
} from '../../../shared/review-selection';
import { AuthorClient, AuthorFailure, messageOf, newKey } from './client';
import { activeReview, busyMessage, checkReview, checkSuggestion, loadReview, type Handoff } from './reviewSession';
import { ReviewCompare } from './ReviewCompare';
import './review.css';

type Props = {
  client: AuthorClient;
  title: string;
  text: string;
  area: RefObject<HTMLTextAreaElement | null>;
  persist: (mode: 'sync' | 'load') => Promise<AuthorDocument>;
  adopt: (next: AuthorDocument, previous: string) => void;
  compact?: boolean;
};
const messages = {
  running: '正在检查，稍后可刷新进度。',
  pending: '已检查选段，等待你的决定。',
  ready: '核对差异后，可只替换这一处。',
  declined: '保留了原文。',
  unchanged: '没有发现需要调整的地方。',
  stopped: '检查已停止。稿件没有改变。',
  applied: '已应用到工作副本。公开版本未改变。',
  expired: '建议已过期，请重新检查。',
  stale: '有新版，请先核对工作副本。',
  interrupted: '检查已中断，没有重新发送。可以手动再试。',
};
const defaultInput = () => ({
  protocolVersion: '1.0' as const,
  runId: newKey(),
  messages: [],
  state: {},
  tools: [],
  context: [],
  forwardedProps: {},
});

export function ReviewTool({ client, title, text, area, persist, adopt, compact }: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const current = useRef(text);
  current.current = text;
  const [selected, setSelected] = useState<ReviewSource | null>(null);
  const [note, setNote] = useState('');
  const [busy, progress] = useState('');
  const [run, setRun] = useState<RunSnapshot | null>(null);
  const [diff, setDiff] = useState<ReviewProposal | null>(null);
  const [copy, setCopy] = useState<AuthorDocument | null>(null);
  const [checked, check] = useState<number[]>([]);
  const [obsolete, markObsolete] = useState(false);
  const beforeEdit = useRef<{ id: string; range: TextRange } | null>(null);
  const changes = diff?.changes ?? [];
  const selective = run?.phase === 'pending' && diff?.applicable && changes.length > 1;
  const include = changes.map((_, i) => i).filter(i => checked.includes(i));
  const fragments = diff?.changes
    ? reviewFragments(diff.original, selective ? include.map(i => changes[i]!) : changes)
    : null;
  const preview = diff?.changes ? fragments?.map(part => part.replacement).join('') : diff?.replacement;
  const [stoppable, setStoppable] = useState('');
  const focus = useRef<{ range: TextRange; scroll: number } | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  function open() {
    const field = area.current;
    const start = field?.selectionStart ?? 0;
    const end = field?.selectionEnd ?? 0;
    focus.current = { range: { start, end }, scroll: field?.scrollTop ?? 0 };
    const source = start === end ? { ok: false as const, reason: 'empty' } : editorSelection(text, 0, start, end);
    setSelected(source.ok ? source.value : null);
    check([]);
    markObsolete(false);
    setNote(
      source.ok
        ? ''
        : source.reason === 'too_long'
          ? '长文请先选择一段不超过 3,000 个字符的正文。'
          : '请在编辑器选中一段完整文字。',
    );
    setRun(null);
    setDiff(null);
    setCopy(null);
    modal.current?.showModal();
  }
  function close() {
    if (busy === '正在保存工作副本' || busy === '正在撤销') return;
    controller.current?.abort();
    controller.current = null;
    setStoppable('');
    progress('');
    modal.current?.close();
    const restore = focus.current;
    requestAnimationFrame(() => {
      const field = area.current;
      if (!field || !restore) return;
      field.focus({ preventScroll: true });
      field.setSelectionRange(restore.range.start, restore.range.end);
      field.scrollTop = restore.scroll;
    });
  }
  async function act(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (controller.current) return;
    const ctrl = new AbortController();
    controller.current = ctrl;
    progress(label);
    setNote('');
    try {
      await task(ctrl.signal);
    } catch (error) {
      if (!ctrl.signal.aborted) {
        setNote(messageOf(error));
        // A stale diff may still be copied. Do not offer an action the server
        // has already fenced off in this or another session.
        if (error instanceof AuthorFailure && [404, 409, 410, 412].includes(error.status)) {
          // Preserve the exact preview and checks, including unchecked edits.
          markObsolete(true);
          setCopy(last => (last ? { ...last, undoProposalId: null } : null));
          setSelected(null);
        }
      }
    } finally {
      if (controller.current === ctrl) {
        controller.current = null;
        setStoppable('');
        progress('');
      }
    }
  }
  async function inspect(state: RunSnapshot, signal: AbortSignal, answer?: Handoff) {
    signal.throwIfAborted();
    let proposal: ReviewProposal | null = null;
    if (state.phase === 'pending' || state.phase === 'ready') {
      proposal = await client.proposal(state.runId);
      signal.throwIfAborted();
      checkSuggestion(state, proposal, current.current, answer);
    }
    if (state.phase !== 'pending' || proposal?.id !== diff?.id) check([]);
    if (state.phase !== run?.phase || proposal?.id !== diff?.id) {
      modal.current?.querySelector('.review-body')?.scrollTo(0, 0);
    }
    markObsolete(false);
    setRun(state);
    setDiff(proposal);
  }
  async function start(signal: AbortSignal) {
    if (!selected || selected.text !== current.current) throw new AuthorFailure(412, 'STALE', busyMessage);
    const document = await persist('sync');
    signal.throwIfAborted();
    setCopy(document);
    if (document.conflict || document.draft.content !== selected.text || selected.text !== current.current)
      throw new AuthorFailure(412, 'STALE', busyMessage);
    const selection = {
      documentId: document.documentId,
      revision: document.revision,
      start: selected.start,
      end: selected.end,
    };
    const input: ReviewInput = { ...defaultInput(), threadId: newKey(), forwardedProps: { selection } };
    setStoppable(input.runId);
    const state = await client.review(input, signal, progress);
    checkReview(state, { ...selection, threadId: input.threadId, runId: input.runId });
    await inspect(state, signal);
  }
  async function resume(signal: AbortSignal) {
    const doc = await persist('load');
    signal.throwIfAborted();
    setCopy(doc);
    const latest = await loadReview(client, doc.documentId, run);
    signal.throwIfAborted();
    if (!latest) {
      setNote('这份稿件暂无可接续的校稿任务。');
      return;
    }
    await inspect(latest, signal);
  }
  async function choose(choice: 'editor' | 'keep', signal: AbortSignal) {
    if (!run?.interruptId || !diff || (choice === 'editor' && (!preview || (selective && !include.length)))) return;
    const payload = choice === 'keep' ? { choice } : { choice, ...(selective ? { include } : {}) };
    const input: ReviewInput = {
      ...defaultInput(),
      threadId: run.threadId,
      parentRunId: run.runId,
      resume: [{ interruptId: run.interruptId, status: 'resolved', payload }],
    };
    const state = await client.review(input, signal, progress);
    checkReview(state, run);
    await inspect(state, signal, {
      choice,
      proposal: diff,
      preview: preview ?? null,
      partial: !!selective && include.length < changes.length,
    });
  }
  async function stop(id: string) {
    controller.current?.abort();
    controller.current = null;
    setStoppable('');
    await act('正在停止', async signal => {
      const state = await client.stop(id);
      if (run) checkReview(state, run);
      await inspect(state, signal);
    });
  }
  async function mutate(undo: boolean, signal: AbortSignal) {
    const proposalId = undo ? copy?.undoProposalId : diff?.id;
    const before = copy?.draft.content;
    if (!copy || !proposalId || current.current !== before || copy.conflict)
      throw new AuthorFailure(412, 'STALE', busyMessage);
    const receipt = await client.save(copy.documentId, copy.revision, {
      edit: undo ? 'undoProposal' : 'applyProposal',
      proposalId,
    });
    const next = await client.document(copy.documentId);
    signal.throwIfAborted();
    if (
      current.current !== before ||
      next.documentId !== copy.documentId ||
      next.revision !== receipt.revision ||
      (!undo && run && diff && next.draft.content !== before.slice(0, run.start) + diff.replacement + before.slice(run.end))
    ) {
      throw new AuthorFailure(412, 'STALE', busyMessage);
    }
    adopt(next, before);
    if (!undo && run && diff) {
      beforeEdit.current = {
        id: proposalId,
        range: { start: editorOffset(before, run.start), end: editorOffset(before, run.end) },
      };
      focus.current = {
        range: {
          start: editorOffset(next.draft.content, run.start),
          end: editorOffset(next.draft.content, run.start + diff.replacement.length),
        },
        scroll: focus.current?.scroll ?? 0,
      };
    } else if (undo && beforeEdit.current?.id === proposalId) {
      focus.current = { range: beforeEdit.current.range, scroll: focus.current?.scroll ?? 0 };
      beforeEdit.current = null;
    }
    setCopy(next);
    setRun(null);
    setDiff(null);
    setSelected(null);
    setNote(undo ? '已撤销。工作副本已同步。' : '已应用到工作副本。公开版本未改变。');
  }

  const active = run && activeReview(run);
  const deciding = active && !obsolete && diff;
  const canUndo = copy?.undoProposalId && (!run || (!active && beforeEdit.current?.id === copy.undoProposalId));
  const refresh = (
    <button type="button" onClick={() => void act('正在读取进度', resume)}>
      {active ? '刷新进度' : '查看上次校稿'}
    </button>
  );
  const mismatch =
    !!copy && (copy.conflict || copy.draft.content !== text || (!!diff && !!run && run.revision !== copy.revision));
  return (
    <>
      <button
        type="button"
        className={compact ? 'review-trigger compact' : 'review-trigger'}
        title="选段校稿"
        aria-label="选段校稿"
        onClick={open}
      >
        <ScanText size={17} />
        {!compact && '选段校稿'}
      </button>
      <dialog
        ref={modal}
        className="review-sheet"
        aria-label="选段校稿"
        onCancel={e => {
          e.preventDefault();
          close();
        }}
      >
        <div className="review-top">
          <strong>选段校稿</strong>
          <button type="button" aria-label="关闭校稿" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <div className="review-body">
          <h3>{title || '未命名草稿'}</h3>
          {run && (
            <p className="review-meta">
              第 {run.revision} 版 · {diff ? Array.from(diff.original).length + ' 字符' : '选段校稿'}
            </p>
          )}
          {!run && selected && (
            <>
              <p className="review-meta">
                {selected.original === selected.text ? '全文' : '选区'} · {Array.from(selected.original).length} 字符
              </p>
              <pre>{selected.original}</pre>
              <p>先把当前稿件同步到本站私有工作副本。只在站内检查所选文字的重复用字、标点和间距，不发送给外部模型。</p>
            </>
          )}
          {diff && (
            <ReviewCompare
              proposal={diff}
              fragments={fragments}
              selected={selective ? checked : null}
              disabled={!!busy || mismatch || obsolete}
              toggle={index =>
                check(values => (values.includes(index) ? values.filter(n => n !== index) : [...values, index]))
              }
            />
          )}
          <p role="status" aria-live="polite" className="review-state">
            {busy ||
              note ||
              (run &&
                (run.phase === 'ready' && changes.length > 1 ? '核对所选改动后再保存工作副本。' : messages[run.phase]))}
          </p>
          {mismatch && <p role="alert">{busyMessage}</p>}
          <div className="review-secondary">
            {diff && preview && (!selective || include.length > 0) && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(preview);
                    setNote('已复制建议。');
                  } catch {
                    setNote('请长按选中建议后复制。');
                  }
                }}
              >
                复制建议
              </button>
            )}
            {deciding && !busy && (
              <>
                {refresh}
                {run?.phase === 'pending' && (
                  <button type="button" onClick={() => void stop(run.runId)}>
                    终止任务
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <div className={'review-actions' + (deciding ? ' decision' : '')}>
          {busy &&
            (stoppable ? (
              <button type="button" onClick={() => void stop(stoppable)}>
                <Square size={14} />
                停止检查
              </button>
            ) : (
              <button type="button" disabled>
                正在处理…
              </button>
            ))}
          {!busy && (
            <>
              {!run && selected && (
                <button className="emphasis" type="button" onClick={() => void act('正在同步', start)}>
                  同步并检查
                  <ChevronRight size={16} />
                </button>
              )}
              {!obsolete && run?.phase === 'pending' && diff && (
                <>
                  <button type="button" onClick={() => void act('正在记录', s => choose('keep', s))}>
                    {selective ? '全部保留原文' : '保留原文'}
                  </button>
                  {diff?.applicable && (
                    <button
                      className="emphasis"
                      type="button"
                      disabled={mismatch || !preview || (!!selective && !include.length)}
                      onClick={() => void act('正在核对', s => choose('editor', s))}
                    >
                      {selective ? (include.length ? '带回 ' + include.length + ' 处' : '带回所选') : '带回编辑器'}
                    </button>
                  )}
                </>
              )}
              {!obsolete && run?.phase === 'ready' && diff && (
                <button
                  className="emphasis"
                  type="button"
                  disabled={mismatch || !diff.applicable}
                  onClick={() => void act('正在保存工作副本', s => mutate(false, s))}
                >
                  <Check size={16} />
                  {changes.length > 1 ? '应用 ' + changes.length + ' 处改动' : '只替换这一处'}
                </button>
              )}
              {!obsolete && run && (run.phase === 'running' || run.phase === 'ready') && (
                <button type="button" onClick={() => void stop(run.runId)}>
                  终止任务
                </button>
              )}
              {canUndo && !obsolete && (
                <button type="button" disabled={mismatch} onClick={() => void act('正在撤销', s => mutate(true, s))}>
                  <Undo2 size={16} />
                  撤销采纳
                </button>
              )}
              {!deciding && (
                <>
                  {refresh}
                  <button type="button" onClick={close}>
                    返回编辑
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
