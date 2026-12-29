import type { z } from 'zod';
import { authorLogin, authorRevoke, documentWrite, type Receipt } from '../../../shared/api/author';
import { AuthorError, maxDocumentBytes, parse, reject, uuid } from '../backend/author/domain';
import { nativeApproval, nativeExchange } from '../../../shared/api/native';
import { authorize, exchange, nativeProject } from '../backend/author/native';
import { access } from '../backend/author/policy';
import {
  authenticateAuthor, devices, revokeDevice, sessionView, signIn, signOut, type Actor,
} from '../backend/author/sessions';
import { operation, operationKey } from '../backend/author/operations';
import { precondition, readDocument, revisionTag, writeDocument } from '../backend/author/documents';
import { documents } from '../backend/author/library';
import { PublicWriteError } from '../backend/services/public-write';
import { apiFail, apiOk } from './http';
import { readJsonBody } from './read-body';

export async function body<T extends z.ZodType>(request: Request, schema: T, limit = 12_000) {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    reject(415, 'JSON_REQUIRED', '请使用 JSON 提交');
  }
  return parse(schema, await readJsonBody(request, limit));
}

async function respond(action: () => Promise<Response>) {
  try {
    const reply = await action();
    reply.headers.set('cache-control', 'private, no-store');
    reply.headers.set('cross-origin-resource-policy', 'same-origin');
    return reply;
  } catch (error) {
    if (error instanceof AuthorError || error instanceof PublicWriteError) return apiFail(error.status, error.code, error.message);
    const code = (error as { code?: string } | null)?.code;
    if (code === '23505' || code === '40P01' || code === '40001') {
      return apiFail(409, 'CONFLICT', '内容已变更或正在处理，请刷新后核对');
    }
    // Do not report raw SQL, parameter values, credentials or validation objects.
    console.error('[author] request failed', typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : 'INTERNAL');
    return apiFail(500, 'INTERNAL_ERROR', '暂时无法完成操作，请稍后重试');
  }
}

export function withAuthor(request: Request, action: (actor: Actor) => Promise<Response>) {
  return respond(async () => action(await authenticateAuthor(request)));
}
export function login(request: Request) {
  return respond(async () => {
    access(request);
    const { data, cookie } = await signIn(request, await body(request, authorLogin));
    const response = apiOk(data);
    if (cookie) response.headers.set('set-cookie', cookie);
    return response;
  });
}
export const authorizeApp = (request: Request) => respond(async () =>
  apiOk(await authorize(nativeProject(request,'web'),await body(request,nativeApproval))));
export const exchangeAppToken = (request: Request) => respond(async () =>
  apiOk(await exchange(nativeProject(request,'native'),await body(request,nativeExchange))));
export const session = (request: Request) => withAuthor(request, async actor => apiOk(sessionView(actor)));
export const logout = (request: Request) => withAuthor(request, async actor => {
  const cookie = await signOut(actor);
  const response = apiOk({ ok: true });
  if (cookie) response.headers.set('set-cookie', cookie);
  return response;
});
export const listDevices = (request: Request) => withAuthor(request, async actor => apiOk(await devices(actor)));
export const removeDevice = (request: Request, id: string) => withAuthor(request, async actor => {
  await revokeDevice(actor, uuid(id), await body(request, authorRevoke));
  return apiOk({ ok: true });
});
export const findOperation = (request: Request, key: string) => withAuthor(request, async actor =>
  apiOk(await operation(actor, key)));
export const library = (request: Request) => withAuthor(request, async actor =>
  apiOk(await documents(actor, new URL(request.url).searchParams)));
export const getDocument = (request: Request, id: string) => withAuthor(request, async actor => {
  const doc = await readDocument(actor, uuid(id));
  const response = apiOk(doc);
  response.headers.set('etag', revisionTag(doc.documentId, doc.revision));
  return response;
});
export function committed(result: { receipt: Receipt; replay: boolean }) {
  const { receipt, replay } = result;
  const response = apiOk(receipt);
  if (replay) response.headers.set('idempotency-replayed', 'true');
  if (receipt.documentId && receipt.revision) response.headers.set('etag', revisionTag(receipt.documentId, receipt.revision));
  return response;
}
export const saveDocument = (request: Request, id: string) => withAuthor(request, async actor => {
  const expected = precondition(request, request.headers.has('if-none-match'));
  return committed(await writeDocument(actor, uuid(id), expected, operationKey(request), await body(request, documentWrite, maxDocumentBytes)));
});
