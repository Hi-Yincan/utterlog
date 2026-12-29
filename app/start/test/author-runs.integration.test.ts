import { expect, test } from 'bun:test';
import { HttpAgent, buildResumeArray, runHttpRequest, transformHttpEventStream, verifyEvents } from '@ag-ui/client';
import { lastValueFrom, toArray } from 'rxjs';
import { doc, integration, put, request, save, unwrap, uuid, workspace } from './support/author';
import { events, list, proposal, run, status, stop } from '../src/server/author-runs';
import { table } from '../src/backend/config';
import { authenticateAuthor } from '../src/backend/author/sessions';
import { protocolInput } from '../src/backend/author/events';
import { startRun, recoverRuns } from '../src/backend/author/runs';
import { sql } from '../src/backend/db/client';
import type { ReviewInput, ReviewProposal, RunSnapshot } from '../../shared/api/author';

const example = '在经过反复尝试之后';
const long = example + '正文。'.repeat(1800) + example + '。\n\n[脚注][^1]\n\n[^1]: 例子\n\n**末尾标记**';
integration('真实工作副本的 AG-UI 交接', () => {
  const me = workspace();
  async function input(text = long, target = example) {
    const documentId = uuid();
    await unwrap(await put(me.a,documentId,'*',save(text)));
    const start = text.lastIndexOf(target);
    return {
      threadId:uuid(), runId:uuid(), state:{}, protocolVersion:'1.0' as const, messages:[], tools:[], context:[],
      forwardedProps:{ selection:{ documentId,revision:1,start,end:start+target.length } },
    } satisfies ReviewInput;
  }
  const post = (v: unknown, token = me.a) => run(request('runs','POST',token,v));
  const read = async (id: string,token = me.b) => unwrap<RunSnapshot>(await status(request('runs/'+id,'GET',token),id));
  const view = async (id: string) => unwrap<ReviewProposal>(await proposal(request('runs/'+id+'/proposal','GET',me.b),id));
  const cancel = async (id: string) => unwrap<RunSnapshot>(await stop(request('runs/'+id+'/stop','POST',me.b),id));
  const answer = (snap: RunSnapshot, choice = 'editor') => ({
    runId:uuid(),threadId:snap.threadId,parentRunId:snap.runId,
    state:{ },messages:[],tools:[],context:[],forwardedProps:{},
    resume:[{ interruptId:snap.interruptId,status:'resolved',payload:{choice} }],
  });
  const consume = async (v: unknown, token = me.a) => {
    const response = await post(v,token);
    if (!response.ok) throw new Error('Unexpected input ' + (await response.text()).slice(0,170));
    return lastValueFrom(transformHttpEventStream(runHttpRequest(async()=>response)).pipe(verifyEvents(),toArray()));
  };
  test('官方客户端读取真实 SSE、中断并恢复。选择本身没有写稿权限', async () => {
    const job = await input();
    const server = Bun.serve({ port:0, hostname:'127.0.0.1', fetch:async incoming => post(await incoming.json()) });
    try {
      const client = new HttpAgent({ url:server.url.href,threadId:job.threadId,initialMessages:[] });
      const outcomes: string[] = [];
      const subscriber = { onRunFinishedEvent:({outcome}:{outcome:string})=>{ outcomes.push(outcome); } };
      await client.runAgent({runId:job.runId, forwardedProps:job.forwardedProps},subscriber);
      expect(client.pendingInterrupts).toHaveLength(1);
      const id = client.pendingInterrupts[0].id;
      const resume = buildResumeArray(client.pendingInterrupts, { [id]:{ status:'resolved',payload:{choice:'editor'} } });
      await client.runAgent({runId:uuid(),resume},subscriber);
      expect(outcomes).toEqual(['interrupt','success']);
      expect(client.state.next).toBe('editor.review');
      expect((await doc(me.a,job.forwardedProps.selection.documentId)).revision).toBe(1);
    } finally { server.stop(true); }
  });
  test('两设备共享待决项，游标重连无正文。应用与撤销严格受版本约束', async () => {
    const job = await input();
    const id = job.forwardedProps.selection.documentId;
    const first = await consume(job);
    expect(first.map(e=>e.type)).toEqual(['RUN_STARTED','STATE_SNAPSHOT','STEP_STARTED','STATE_DELTA','STEP_FINISHED',
      'STATE_SNAPSHOT','MESSAGES_SNAPSHOT','RUN_FINISHED']);
    expect(JSON.stringify(first)).not.toContain(example);
    const snap = await read(job.runId);
    expect(snap.phase).toBe('pending');
    expect(JSON.stringify(snap)).not.toContain(example);
    const tasks = await unwrap<RunSnapshot[]>(await list(request('runs?documentId='+id,'GET',me.b)));
    expect(tasks[0].runId).toBe(job.runId);
    const diff = await view(snap.runId);
    expect(diff).toMatchObject({ applicable:true,original:example,replacement:'经过反复尝试后' });
    const replay = await events(request('runs/'+job.runId+'/events','GET',me.b,undefined,{'last-event-id':'5'}),job.runId);
    expect([...((await replay.text()).matchAll(/^id: (\d+)$/gm))].map(m=>Number(m[1]))).toEqual([6,7,8]);
    expect((await events(request('runs','GET',me.b,undefined,{'last-event-id':'99'}),job.runId)).status).toBe(409);
    expect(await consume(job,me.b)).toEqual(first);
    const edit = { edit:'applyProposal',proposalId:diff.id };
    expect((await put(me.b,id,1,edit)).status).toBe(409);
    const reply = answer(snap);
    const next = await consume(reply,me.b);
    expect(await consume(reply)).toEqual(next);
    expect((await post(answer(snap,'keep'))).status).toBe(409);
    expect((await read(job.runId)).phase).toBe('ready');
    expect((await doc(me.b,id)).draft.content).toBe(long);
    const key = uuid();
    const both = await Promise.all([me.a,me.b].map(token=>put(token,id,1,edit,key)));
    expect(both.map(r=>r.status)).toEqual([200,200]);
    const revised = await doc(me.b,id);
    expect(revised).toMatchObject({ revision:2,changed:true,undoProposalId:diff.id,source:null });
    const {start,end} = job.forwardedProps.selection;
    expect(revised.draft.content).toBe(long.slice(0,start) + diff.replacement + long.slice(end));
    expect((await put(me.a,id,1,edit)).status).toBe(412);
    expect((await put(me.b,id,2,{ edit:'undoProposal',proposalId:diff.id })).ok).toBeTrue();
    expect((await doc(me.a,id)).draft.content).toBe(long);
    expect((await read(job.runId)).phase).toBe('applied');
  });
  test('逐条选择只带回勾选项，另一台设备复核后再落稿，撤销逐字恢复', async () => {
    const source = '这是一段的的文字，已经结束。。';
    const text = long + '\n\n' + source + '\n\n' + source + '\n\n尾注仍在。';
    const job = await input(text, source);
    const { documentId, start, end } = job.forwardedProps.selection;
    const events = await consume(job);
    const pending = await read(job.runId);
    const all = await view(job.runId);
    expect(all.changes?.map(c => [source.slice(c.start, c.end), c.replacement])).toEqual([
      ['的的', '的'],
      ['。。', '。'],
    ]);
    expect(all.replacement).toBe('这是一段的文字，已经结束。');
    expect(JSON.stringify(events)).not.toContain(source);
    const send = (include: unknown, choice = 'editor') => ({
      ...answer(pending),
      resume: [{ interruptId: pending.interruptId, status: 'resolved', payload: { choice, include } }],
    });
    for (const indices of [[], [0, 0], [2], [1, 0], [-1], ['1'], [0.5], Array(25).fill(1)]) {
      expect((await post(send(indices))).status).toBe(400);
    }
    expect((await post(send([1], 'keep'))).status).toBe(400);
    expect((await post(send([{ start: 0, end: 1, replacement: '任意文本' }]))).status).toBe(400);
    expect((await read(job.runId)).phase).toBe('pending');
    const reply = send([1]);
    const acknowledged = await consume(reply, me.b);
    expect(await consume(reply)).toEqual(acknowledged);
    expect(JSON.stringify(acknowledged)).not.toContain(source);
    expect((await post(send([0]))).status).toBe(409);
    const ready = await read(job.runId, me.a);
    const partial = await view(job.runId);
    expect(partial.id).not.toBe(all.id);
    expect(partial.id).toBe(ready.proposalId);
    expect(partial.replacement).toBe('这是一段的的文字，已经结束。');
    expect(partial.reason).toBe('删除重复标点');
    expect(partial.changes).toEqual([all.changes![1]]);
    expect((await doc(me.a, documentId)).draft.content).toBe(text);
    expect((await put(me.a, documentId, 1, { edit: 'applyProposal', proposalId: all.id })).ok).toBeFalse();
    const key = uuid();
    const accepted = { edit: 'applyProposal', proposalId: partial.id };
    expect((await put(me.a, documentId, 1, accepted, key)).ok).toBeTrue();
    expect((await put(me.b, documentId, 1, accepted, key)).ok).toBeTrue();
    const revised = await doc(me.b, documentId);
    expect(revised).toMatchObject({ revision: 2, source: null, undoProposalId: partial.id });
    expect(revised.draft.content).toBe(text.slice(0, start) + partial.replacement + text.slice(end));
    expect((await put(me.b, documentId, 2, { edit: 'undoProposal', proposalId: partial.id })).ok).toBeTrue();
    expect((await doc(me.a, documentId)).draft.content).toBe(text);
  });
  test('拒绝、取消与重复停止都保留稿件', async () => {
    for (const action of ['keep', 'cancel', 'stop']) {
      const job = await input();
      await consume(job);
      const snap = await read(job.runId);
      if (action === 'stop') {
        expect((await cancel(job.runId)).phase).toBe('stopped');
        expect((await cancel(job.runId)).phase).toBe('stopped');
      } else {
        const reply = answer(snap, 'keep');
        await consume(
          action === 'keep' ? reply : { ...reply, resume: [{ interruptId: snap.interruptId, status: 'cancelled' }] },
        );
      }
      expect((await post(answer(snap))).status).toBe(409);
      expect((await doc(me.a, snap.documentId)).draft.content).toBe(long);
    }
  });
  test('中断、停止、超时都不能被迟到的计算覆盖，重连不再执行', async () => {
    for (const action of ['stop','timeout','restart']) {
      const job=await input();
      const actor = await authenticateAuthor(request('runs','GET',me.a));
      const pending=await startRun(actor,protocolInput(job));
      expect(pending.finish).toBeDefined();
      if (action === 'stop') await cancel(job.runId);
      else if (action === 'timeout') await sql.unsafe(`update ${table('author_runs')} set created_at=created_at-60 where run_id=$1`,[job.runId]);
      else await recoverRuns(true);
      expect((await pending.finish!()).at(-1)?.type).toBe('RUN_ERROR');
      expect((await read(job.runId)).phase).toBe(action==='stop'?'stopped':'interrupted');
      expect((await startRun(actor,protocolInput(job))).finish).toBeUndefined();
    }
  });
  test('缺项、错误线程、越权工具、过期与受保护节点',async()=>{
    const job=await input('这是 `代码的的`','代码的的');
    expect((await post({...job,tools:[{name:'publish',description:'test',parameters:{}}]})).status).toBe(400);
    await consume(job);
    const snap=await read(job.runId);
    expect((await view(job.runId)).applicable).toBeFalse();
    const reply=answer(snap);
    expect((await post({...reply,resume:[]})).status).toBe(400);
    expect((await post({...reply,threadId:uuid()})).status).toBe(404);
    expect((await post({...reply,resume:[{...reply.resume[0],interruptId:uuid()}]})).status).toBe(409);
    expect((await post({...reply,resume:reply.resume.concat(reply.resume)})).status).toBe(400);
    expect((await post({...job,state:{publish:true}})).status).toBe(409);
    await sql.unsafe(`update ${table('author_runs')} set expires_at=0 where run_id=$1`,[job.runId]);
    expect((await post(reply)).status).toBe(410);
    expect((await read(job.runId)).phase).toBe('expired');
  });
  test('生成后改稿、无建议、关闭开关和普通手动编辑',async()=>{
    const job=await input();
    await consume(job);
    const snap=await read(job.runId);
    expect((await put(me.b,snap.documentId,1,save('另一设备新稿'))).ok).toBeTrue();
    expect((await read(job.runId)).phase).toBe('stale');
    expect((await post(answer(snap))).status).toBe(412);
    const empty=await input('文稿清晰。','文稿清晰。');
    await consume(empty);
    expect((await read(empty.runId)).phase).toBe('unchanged');
    process.env.AUTHOR_REVIEW='0';
    try {
      expect((await post(await input())).status).toBe(404);
      expect((await put(me.b,snap.documentId,2,save('只手动写'))).ok).toBeTrue();
    } finally { process.env.AUTHOR_REVIEW='1'; }
  });
});
