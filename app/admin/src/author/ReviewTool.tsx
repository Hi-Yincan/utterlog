import { useEffect, useRef, useState, type RefObject } from 'react';
import { Check, ChevronRight, ScanText, Square, Undo2, X } from 'lucide-react';
import type { AuthorDocument, ReviewInput, ReviewProposal, RunSnapshot } from '../../../shared/api/author';
import { editorSelection, editorOffset, type ReviewSource, type TextRange } from '../../../shared/review-selection';
import { AuthorClient, AuthorFailure, messageOf, newKey } from './client';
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
  running: '正在检查，稍后可刷新进度。', pending: '已检查选段，等待你的决定。', ready: '核对差异后，可只替换这一处。',
  declined:'保留了原文。', unchanged:'没有发现需要调整的地方。', stopped:'检查已停止。稿件没有改变。',
  applied:'已应用到工作副本。公开版本未改变。', expired:'建议已过期，请重新检查。', stale:'有新版，请先核对工作副本。',
  interrupted:'检查已中断，没有重新发送。可以手动再试。',
};
const busyMessage = '选段或工作副本已经变化。已保留输入，请在编辑器重新核对。';
const defaultInput = () => ({ protocolVersion:'1.0' as const,runId:newKey(),messages:[],state:{},tools:[],context:[],forwardedProps:{} });

export function ReviewTool({ client,title,text,area,persist,adopt,compact }: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const current = useRef(text);
  current.current = text;
  const [selected,setSelected] = useState<ReviewSource | null>(null);
  const [note,setNote] = useState('');
  const [busy,progress] = useState('');
  const [run,setRun] = useState<RunSnapshot | null>(null);
  const [diff,setDiff] = useState<ReviewProposal | null>(null);
  const [copy,setCopy] = useState<AuthorDocument | null>(null);
  const [stoppable,setStoppable] = useState('');
  const focus = useRef<{ range: TextRange; scroll: number } | null>(null);
  useEffect(()=>()=>{ controller.current?.abort(); },[]);

  function open() {
    const field = area.current;
    const start = field?.selectionStart ?? 0;
    const end = field?.selectionEnd ?? 0;
    focus.current = {range:{start,end},scroll:field?.scrollTop ?? 0};
    const source = editorSelection(text,0,start,end);
    setSelected(source.ok ? source.value : null);
    setNote(source.ok ? '' : source.reason === 'too_long' ? '长文请先选择一段不超过 3,000 个字符的正文。' : '请在编辑器选中一段完整文字。');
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
    requestAnimationFrame(()=>{
      const field = area.current;
      if (!field || !restore) return;
      field.focus({preventScroll:true});
      field.setSelectionRange(restore.range.start,restore.range.end);
      field.scrollTop = restore.scroll;
    });
  }
  async function act(label: string, task: (signal: AbortSignal)=>Promise<void>) {
    if (controller.current) return;
    const ctrl = new AbortController();
    controller.current = ctrl;
    progress(label);
    setNote('');
    try { await task(ctrl.signal); }
    catch (error) { if (!ctrl.signal.aborted) setNote(messageOf(error)); }
    finally {
      if (controller.current === ctrl) {
        controller.current = null;
        setStoppable('');
        progress('');
      }
    }
  }
  async function inspect(state: RunSnapshot, signal: AbortSignal) {
    signal.throwIfAborted();
    setRun(state);
    setDiff(null);
    if (state.phase === 'pending' || state.phase === 'ready') {
      const proposal = await client.proposal(state.runId);
      signal.throwIfAborted();
      setDiff(proposal);
    }
  }
  async function start(signal: AbortSignal) {
    if (!selected || selected.text !== current.current) throw new AuthorFailure(412,'STALE',busyMessage);
    const document = await persist('sync');
    signal.throwIfAborted();
    setCopy(document);
    if (document.conflict || document.draft.content !== selected.text || selected.text !== current.current) throw new AuthorFailure(412,'STALE',busyMessage);
    const input: ReviewInput = { ...defaultInput(), threadId:newKey(), forwardedProps:{selection:{
      documentId:document.documentId, revision:document.revision,start:selected.start,end:selected.end,
    }} };
    setStoppable(input.runId);
    const state = await client.review(input,signal,progress);
    await inspect(state,signal);
  }
  async function resume(signal: AbortSignal) {
    const doc = await persist('load');
    signal.throwIfAborted();
    setCopy(doc);
    const tasks = await client.runs(doc.documentId);
    signal.throwIfAborted();
    const latest = tasks.find(t=>['running','pending','ready'].includes(t.phase)) ?? tasks[0];
    if (!latest) { setNote('这份稿件暂无可接续的校稿任务。'); return; }
    await inspect(latest,signal);
  }
  async function choose(choice: 'editor' | 'keep', signal: AbortSignal) {
    if (!run?.interruptId) return;
    const input: ReviewInput = {
      ...defaultInput(),threadId:run.threadId,parentRunId:run.runId,
      resume:[{interruptId:run.interruptId,status:'resolved',payload:{choice}}],
    };
    await inspect(await client.review(input,signal,progress),signal);
  }
  async function stop(id: string) {
    controller.current?.abort();
    controller.current = null;
    setStoppable('');
    await act('正在停止', async signal=>inspect(await client.stop(id),signal));
  }
  async function mutate(undo: boolean,signal: AbortSignal) {
    const proposalId = undo ? copy?.undoProposalId : diff?.id;
    const before = copy?.draft.content;
    if (!copy || !proposalId || current.current !== before || copy.conflict) throw new AuthorFailure(412,'STALE',busyMessage);
    const receipt = await client.save(copy.documentId,copy.revision,{edit:undo?'undoProposal':'applyProposal',proposalId});
    const next = await client.document(copy.documentId);
    signal.throwIfAborted();
    if (current.current !== before || next.revision !== receipt.revision) throw new AuthorFailure(412,'STALE',busyMessage);
    adopt(next,before);
    const start = run?.start ?? 0;
    const end = undo ? run?.end ?? start : start + (diff?.replacement.length ?? 0);
    focus.current = {range:{start:editorOffset(next.draft.content,start),end:editorOffset(next.draft.content,end)},scroll:focus.current?.scroll ?? 0};
    setCopy(next);
    setRun(null);
    setDiff(null);
    setSelected(null);
    setNote(undo ? '已撤销。工作副本已同步。' : '已应用到工作副本。公开版本未改变。');
  }

  const mismatch = !!copy && (copy.conflict || copy.draft.content !== text || (!!diff && !!run && run.revision !== copy.revision));
  return <>
    <button type="button" className={compact ? 'review-trigger compact' : 'review-trigger'} title="选段校稿" aria-label="选段校稿" onClick={open}>
      <ScanText size={17}/>{!compact && '选段校稿'}
    </button>
    <dialog ref={modal} className="review-sheet" aria-label="选段校稿" onCancel={e=>{e.preventDefault();close();}}>
      <div className="review-top"><strong>选段校稿</strong><button type="button" aria-label="关闭校稿" onClick={close}><X size={18}/></button></div>
      <div className="review-body">
        <h3>{title || '未命名草稿'}</h3>
        {run && <p className="review-meta">第 {run.revision} 版 · {diff ? Array.from(diff.original).length + ' 字符' : '选段校稿'}</p>}
        {!run && selected && <>
          <p className="review-meta">{selected.original === selected.text ? '全文' : '选区'} · {Array.from(selected.original).length} 字符</p>
          <pre>{selected.original}</pre>
          <p>先把当前稿件同步到本站私有工作副本。只在站内检查所选文字的重复用字、标点和间距，不发送给外部模型。</p>
        </>}
        {diff && <div className="review-diff">
          <span>原文</span><pre>{diff.original}</pre><span>建议</span><pre>{diff.replacement}</pre>
          <p>{diff.reason}。{!diff.applicable && '选段包含格式或受保护内容，仅支持复制。'}</p>
        </div>}
        <p role="status" aria-live="polite" className="review-state">{busy || note || (run && messages[run.phase])}</p>
        {mismatch && <p role="alert">{busyMessage}</p>}
        {diff && <button type="button" onClick={async()=>{
          try { await navigator.clipboard.writeText(diff.replacement); setNote('已复制建议。'); }
          catch { setNote('请长按选中建议后复制。'); }
        }}>复制建议</button>}
      </div>
      <div className="review-actions">
        {busy && (stoppable ? <button type="button" onClick={()=>void stop(stoppable)}><Square size={14}/>停止检查</button> :
          <button type="button" disabled>正在处理…</button>)}
        {!busy && <>
          {!run && selected && <button className="emphasis" type="button" onClick={()=>void act('正在同步',start)}>同步并检查<ChevronRight size={16}/></button>}
          {run?.phase === 'pending' && <>
            <button type="button" onClick={()=>void act('正在记录',s=>choose('keep',s))}>保留原文</button>
            {diff?.applicable && <button className="emphasis" type="button" disabled={mismatch} onClick={()=>void act('正在核对',s=>choose('editor',s))}>带回编辑器</button>}
          </>}
          {run?.phase === 'ready' && diff && <button className="emphasis" type="button" disabled={mismatch || !diff.applicable}
            onClick={()=>void act('正在保存工作副本',s=>mutate(false,s))}><Check size={16}/>只替换这一处</button>}
          {run && ['running','pending','ready'].includes(run.phase) &&
            <button type="button" onClick={()=>void stop(run.runId)}>终止任务</button>}
          {copy?.undoProposalId && !run && <button type="button" disabled={mismatch}
            onClick={()=>void act('正在撤销',s=>mutate(true,s))}><Undo2 size={16}/>撤销采纳</button>}
          <button type="button" onClick={()=>void act('正在读取进度',resume)}>{run ? '刷新进度' : '查看上次校稿'}</button>
          <button type="button" onClick={close}>返回编辑</button>
        </>}
      </div>
    </dialog>
  </>;
}
