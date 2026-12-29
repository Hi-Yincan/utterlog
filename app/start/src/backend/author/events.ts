import { EventSchema, RunAgentInputSchema } from '@ag-ui/core/schemas';
import { EventEncoder } from '@ag-ui/encoder';
import { z } from 'zod';
import { reviewChoice, reviewInput, type ReviewInput, type ReviewPhase } from '../../../../shared/api/author';
import { invalid, parse, reject } from './domain';
import type { Selection } from './review';

const encoder = new EventEncoder();
const stepName = '校对选中段落';
type IDs = { runId: string; threadId: string; parentRunId?: string };
export type WireEvent = z.infer<typeof EventSchema>;
export const wireEvent = (event: unknown) => EventSchema.parse(event);

export function protocolInput(value: unknown): ReviewInput {
  // Only the local subset may request work. No user-supplied messages, context or state grants tools.
  if (!RunAgentInputSchema.safeParse(value).success) invalid();
  const input = parse(reviewInput, value);
  if (input.resume?.length) {
    if (input.parentRunId === input.runId) invalid();
  } else if (!input.forwardedProps.selection || input.parentRunId) {
    reject(400, 'SELECTION_REQUIRED', '请先核对校稿范围');
  }
  return input;
}

export function opening(ids: IDs, s: Selection): WireEvent[] {
  return [
    { type: 'RUN_STARTED', ...ids, protocolVersion: '1.0' },
    { type: 'STATE_SNAPSHOT', snapshot: { documentId: s.documentId, revision: s.revision, completed: 0, proposalIds: [] } },
    { type: 'STEP_STARTED', stepName },
  ].map(wireEvent);
}
export function completion(ids: IDs, s: Selection, proposalId: string | null, expires: number): WireEvent[] {
  const proposalIds = proposalId ? [proposalId] : [];
  const snapshot = { documentId: s.documentId, revision: s.revision, completed: 1, proposalIds };
  const outcome = proposalId ? {
    type: 'interrupt', interrupts: [{
      id: s.interruptId, message: '保留原句，还是带入编辑器核对？', reason: 'input_required',
      responseSchema: z.toJSONSchema(reviewChoice), expiresAt: new Date(expires * 1000).toISOString(),
    }],
  } : { type: 'success' };
  return [
    { type: 'STATE_DELTA', delta: [
      { op: 'replace', path: '/completed', value: 1 },
      { op: 'replace', path: '/proposalIds', value: proposalIds },
    ] },
    { type: 'STEP_FINISHED', stepName },
    { type: 'STATE_SNAPSHOT', snapshot },
    { type: 'MESSAGES_SNAPSHOT', messages: [] },
    { type: 'RUN_FINISHED', ...ids, outcome },
  ].map(wireEvent);
}
export function handoff(ids: IDs, selection: Selection, phase: 'declined' | 'ready', proposalId?: string) {
  const next = phase === 'ready' ? 'editor.review' : 'editor.keep';
  return [
    { type: 'RUN_STARTED', ...ids, protocolVersion: '1.0' },
    {
      type: 'STATE_SNAPSHOT',
      snapshot: {
        documentId: selection.documentId,
        revision: selection.revision,
        next,
        proposalIds: proposalId ? [proposalId] : [],
      },
    },
    {
      type: 'RUN_FINISHED',
      runId: ids.runId,
      threadId: ids.threadId,
      outcome: { type: 'success' },
      result: { handoff: next },
    },
  ].map(wireEvent);
}
export function failure(phase: ReviewPhase) {
  return wireEvent({ type: 'RUN_ERROR', code: phase.toUpperCase(), message: phase === 'stopped' ? '任务已停止' :
    phase === 'stale' ? '有新版，请重新选择段落' : '检查已中断，请手动重试' });
}
export function cursor(request: Request) {
  const id = request.headers.get('last-event-id') ?? '0';
  if (!/^(0|[1-9]\d{0,5})$/.test(id)) invalid();
  return Number(id);
}

// SSE ids are transport cursors, not properties of AG-UI event objects. Disconnecting only
// detaches the subscriber. The worker stores its terminal result, including interruptions.
export function eventResponse(events: WireEvent[], after: number, finish?: () => Promise<WireEvent[]>) {
  if (after > events.length) reject(409, 'CURSOR_GAP', '进度不连续，请读取最新任务');
  let detached = false;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      function send(batch: WireEvent[], start: number) {
        for (let i = start; i < batch.length && !detached; i++) {
          const data = 'id: ' + (i + 1) + '\n' + encoder.encodeSSE(wireEvent(batch[i]));
          controller.enqueue(new TextEncoder().encode(data));
        }
      }
      try {
        send(events, after);
        if (finish) send(await finish(), events.length);
      } catch {
        if (!detached) controller.error(new Error('stream interrupted'));
        return;
      }
      if (!detached) controller.close();
    },
    cancel() { detached = true; },
  });
  return new Response(body, { headers: {
    'content-type': encoder.getContentType() + '; charset=utf-8',
    'cache-control': 'private, no-store, no-transform', 'x-accel-buffering': 'no',
  } });
}
