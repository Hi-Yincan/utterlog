import type {
  AuthorDocument, AuthorLogin, AuthorSession, AuthorRevoke, Device, DocumentWrite, LibraryPage, OperationState,
  Receipt, ReviewInput, ReviewProposal, RunSnapshot, MediaPage, AuthorMedia, PublishIntent, Categories,
} from '../../../shared/api/author';

import type { AuthorizedCode, NativeApproval } from '../../../shared/api/native';
import { commentTag } from '../../../shared/comment-target';
import type { AuthorOverview, CommentDetail, CommentTarget, ConfirmDecision,
  DecisionInput, InboxPage, ReplyDraft, ReviewDecision } from '../../../shared/api/inbox';

export class AuthorFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
export const messageOf = (error: unknown) => error instanceof AuthorFailure ? error.message : '连接中断，请稍后重试';
export const newKey = () => crypto.randomUUID() as string;
const revisionTag = (id:string, revision:number)=>`"${id}.r${revision}"`;
const condition = (id: string, revision: number, key: string) => ({
  'Idempotency-Key': key, ...(revision ? { 'If-Match': revisionTag(id,revision) } : { 'If-None-Match': '*' }),
});
type Params = { method?: string; data?: unknown; headers?: HeadersInit; signal?: AbortSignal; timeout?: number };

export class AuthorClient {
  private readonly base = '/api/v1/author/';
  private csrf = '';
  onExpired?: () => void;
  constructor(private readonly adminToken?: () => string | null) {}

  private async send(path: string, params: Params = {}) {
    const { data, method = 'GET', timeout = 18_000 } = params;
    const headers = new Headers(params.headers);
    headers.set('X-Utterlog-Client', this.adminToken ? 'admin' : 'web');
    if (this.adminToken) headers.set('Authorization', 'Bearer ' + (this.adminToken() || ''));
    else if (this.csrf) headers.set('X-Utterlog-CSRF', this.csrf);
    const time = AbortSignal.timeout(timeout);
    const binary=data instanceof Blob || data instanceof FormData;
    if (data!==undefined && !binary) headers.set('Content-Type','application/json');
    const response = await fetch(this.base + path, {
      method, headers, credentials: this.adminToken || path==='native/authorize' ? 'omit' : 'same-origin', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'same-origin', signal: params.signal ? AbortSignal.any([params.signal,time]) : time,
      ...(data !== undefined ? { body: binary ? data : JSON.stringify(data) } : {}),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
      const code = body?.error?.code || 'UNAVAILABLE';
      if (response.status === 401 && code === 'SESSION_EXPIRED') {
        this.csrf = '';
        this.onExpired?.();
      }
      throw new AuthorFailure(response.status,code,body?.error?.message || '服务暂时无法访问');
    }
    return response;
  }
  private async json<T>(path: string, params?: Params) {
    const response = await this.send(path,params);
    const body = await response.json() as { success?: boolean; data: T };
    if (!body.success || !Object.hasOwn(body,'data')) throw new AuthorFailure(502,'INVALID_RESPONSE','服务返回格式异常');
    return body.data;
  }

  authorize = (data:NativeApproval) => this.json<AuthorizedCode>('native/authorize',{method:'POST',data});
  async session(login?: AuthorLogin) {
    const info = login ? await this.json<AuthorSession>('session',{method:'POST',data:login}) : await this.json<AuthorSession>('session');
    this.csrf = info.csrf ?? '';
    return info;
  }
  async logout() {
    await this.json('session',{method:'DELETE'});
    this.csrf = '';
  }
  devices = () => this.json<Device[]>('devices');
  revoke = (id: string, data: AuthorRevoke) => this.json('devices/'+id+'/revoke',{method:'POST',data});
  library = (q: URLSearchParams) => this.json<LibraryPage>('documents?' + q);
  document = (id: string) => this.json<AuthorDocument>('documents/' + id);
  receipt = (key: string) => this.json<OperationState>('operations/' + key);

  async submit(path: string, params: Params, key: string): Promise<Receipt> {
    try {
      return await this.json<Receipt>(path,params);
    } catch (error) {
      if (error instanceof AuthorFailure && error.status < 500 && error.status !== 408) throw error;
      const status = await this.receipt(key).catch(() => null);
      if (status?.state === 'committed') return status.receipt;
      throw new AuthorFailure(0,'UNKNOWN','结果待核实，请先检查本次操作的回执');
    }
  }
  save(id: string, revision: number, data: DocumentWrite, key = newKey()) {
    return this.submit('documents/' + id, { method: 'PUT', data, headers: condition(id,revision,key) }, key);
  }
  categories = () => this.json<Categories>('categories');
  media = (page:number) => this.json<MediaPage>('media?page='+page);
  async picture(id:string,signal:AbortSignal) {
    return (await this.send('media/'+id,{signal,timeout:45_000})).blob();
  }
  upload = (id:string,file:Blob) => this.json<AuthorMedia>('media/'+id,{method:'PUT',data:file,timeout:60_000});
  preview = (id:string,revision:number) => this.json<PublishIntent>('documents/'+id+'/preview',{
    method:'POST',headers:{'If-Match':revisionTag(id,revision)},
  });
  publish(id:string,revision:number,confirmation:string,key:string) {
    return this.submit('documents/'+id+'/publish',{
      method:'POST',data:{confirmation},headers:condition(id,revision,key),
    },key);
  }
  overview = () => this.json<AuthorOverview>('overview');
  inbox = (query:URLSearchParams) => this.json<InboxPage>('comments?'+query);
  comment = (ref:CommentTarget) => this.json<CommentDetail>('comments/'+ref.kind+'/'+ref.id);
  saveReply(target:CommentDetail,data:ReplyDraft,key:string) {
    return this.submit('comments/'+target.kind+'/'+target.id+'/draft',{
      method:'PUT', data, headers:{'If-Match':commentTag(target.version),'Idempotency-Key':key},
    },key);
  }
  previewComment(target:CommentDetail,data:DecisionInput) {
    return this.json<ReviewDecision>('comments/'+target.kind+'/'+target.id+'/preview',{
      method:'POST',data,headers:{'If-Match':commentTag(target.version)},
    });
  }
  decide(target:CommentDetail,data:ConfirmDecision,key:string) {
    return this.submit('comments/'+target.kind+'/'+target.id+'/commit',{
      method:'POST',data,headers:{'If-Match':commentTag(target.version),'Idempotency-Key':key},
    },key);
  }
  runs = (id: string) => this.json<RunSnapshot[]>('runs?documentId='+encodeURIComponent(id));
  snapshot = (id: string) => this.json<RunSnapshot>('runs/'+id);
  proposal = (id: string) => this.json<ReviewProposal>('runs/'+id+'/proposal');
  stop = (id: string) => this.json<RunSnapshot>('runs/'+id+'/stop',{method:'POST'});
  async review(input: ReviewInput, signal: AbortSignal, onProgress: (text: string) => void) {
    let last = 0;
    const receive = (index: number, message: string) => {
      if (index !== last + 1) throw new Error('sequence');
      last = index;
      const labels: Record<string,string> = {
        RUN_STARTED:'已接收选段', STEP_STARTED:'正在检查选段', STEP_FINISHED:'正在核对修改范围', RUN_FINISHED:'正在读取结果',
      };
      if (Object.hasOwn(labels, message)) onProgress(labels[message]!);
    };
    try {
      const response = await this.send('runs',{method:'POST',data:input,signal});
      await consumeProgress(response,receive);
    } catch (e) {
      if (signal.aborted || (e instanceof AuthorFailure && e.status < 500)) throw e;
      // Replay only transport frames. Never resubmit the material or execute a JSON patch from the wire.
      try {
        const events = await this.send('runs/'+input.runId+'/events',{headers:{'Last-Event-ID':String(last)},signal});
        await consumeProgress(events,receive);
      } catch { /* An authoritative snapshot also supports older or interrupted streams. */ }
    }
    if (signal.aborted) throw signal.reason;
    return this.snapshot(input.runId);
  }
}

// The renderer is intentionally limited to fixed progress labels. The server independently
// authorizes and returns the current selection, proposal and allowed actions after each stream.
export async function consumeProgress(response: Response, notify: (seq: number, message: string) => void) {
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('media');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let buffer = '';
  try {
    while (true) {
      const { done,value } = await reader.read();
      buffer += decoder.decode(value,{stream:!done});
      if (buffer.length > 131_072) throw new Error('limit');
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      for (const frame of frames) {
        const id = /^id:\s*(\d+)$/m.exec(frame)?.[1];
        const content = frame.split(/\r?\n/).filter(s=>s.startsWith('data:')).map(s=>s.slice(5).trimStart()).join('\n');
        if (!content) continue;
        if (!id) throw new Error('cursor');
        const event = JSON.parse(content);
        notify(Number(id), String(event.type));
      }
      if (done) break;
    }
    if (buffer.trim()) throw new Error('truncated');
  } finally { await reader.cancel().catch(()=>{}); }
}
