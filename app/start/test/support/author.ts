import { afterAll, beforeAll, describe, expect } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { config, table } from '../../src/backend/config';
import { sql, initDb } from '../../src/backend/db/client';
import { login, saveDocument, getDocument } from '../../src/server/author';
import type { AuthorDraft, AuthorSession, AuthorDocument, DocumentWrite, Receipt } from '../../../shared/api/author';

export const integration = process.env.UTTERLOG_TRANSACTION_INTEGRATION_DB === '1' ? describe : describe.skip;

export const draft = (content: string, title = '虚构稿') => ({ title, content, tags: [], categoryIds: [], images: [] } satisfies AuthorDraft);
export const save = (content: string): DocumentWrite => ({ edit: 'save', kind: 'post', draft: draft(content) });

export const uuid = randomUUID;
export const origin = new URL(config.appUrl).hostname === 'localhost' ? 'https://author.example.test' : 'https://localhost';
export function request(path: string, method: string, token: string, data?: unknown, headers: Record<string,string> = {}) {
  return new Request(origin + '/api/v1/author/' + path, {
    method, headers: {
      'x-utterlog-client': 'native', 'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers,
    },
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
  });
}
export function writeHeaders(expected: string | number, id: string, key: string = uuid()) {
  return {
    'idempotency-key': key,
    ...(expected === '*' ? { 'if-none-match': '*' } : { 'if-match': typeof expected === 'number' ? `"${id}.r${expected}"` : expected }),
  };
}
export function put(token: string, id: string, expected: string | number, value: unknown, key: string = uuid()) {
  return saveDocument(request('documents/' + id, 'PUT', token, value, writeHeaders(expected, id, key)), id);
}
export function get(token: string, id: string) {
  return getDocument(request('documents/' + id, 'GET', token), id);
}
export async function unwrap<T>(response: Response): Promise<T> {
  const envelope = await response.json() as { data: T; error?: { code: string } };
  if (!response.ok) throw new Error('Unexpected status ' + response.status + ' ' + envelope.error?.code);
  return envelope.data;
}
export const doc = async (token: string, id: string) => unwrap<AuthorDocument>(await get(token, id));
export async function openSource(token: string, kind: 'moment' | 'post', sourceId: number) {
  const receipt = await unwrap<Receipt>(await put(token, uuid(), '*', { edit: 'open', kind, sourceId }));
  return receipt.documentId!;
}
export function workspace() {
  const username = 'test-' + uuid().slice(0, 12);
  const email = username + '@example.test';
  const password = uuid();
  const env = { AUTHOR_WORKSPACE: process.env.AUTHOR_WORKSPACE, AUTHOR_ORIGIN: process.env.AUTHOR_ORIGIN, AUTHOR_REVIEW: process.env.AUTHOR_REVIEW };
  const credentials = { email, password, label: '临时设备', platform: 'ios' };
  const state = { userId: 0, a: '', b: '', idA: '', idB: '', credentials };
  async function device(label: string) {
    const response = await login(request('session', 'POST', '', { ...credentials, label }));
    return unwrap<AuthorSession>(response);
  }
  beforeAll(async () => {
    const [db] = await sql`select current_database() as name`;
    if (!/test/i.test(db?.name || '')) throw new Error('Requires a disposable test database');
    await initDb();
    process.env.AUTHOR_ORIGIN = origin;
    process.env.AUTHOR_WORKSPACE = '1';
    process.env.AUTHOR_REVIEW = '1';
    const users = await sql.unsafe(`insert into ${table('users')} (username,email,password,role,status)
        values ($1,$2,$3,'admin','active') returning id`,
      [username, email, await Bun.password.hash(password, { algorithm: 'bcrypt', cost: 4 })]);
    state.userId = Number(users[0].id);
    const [a,b] = await Promise.all([device('一号'),device('二号')]);
    state.a = a.token!;
    state.b = b.token!;
    state.idA = a.deviceId!;
    state.idB = b.deviceId!;
    expect(state.a).toBeTruthy();
  }, 30_000);
  afterAll(async () => {
    for (const [k,v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    if (!state.userId) return;
    for (const resource of ['posts', 'moments']) await sql.unsafe(`delete from ${table(resource)} where author_id=$1`, [state.userId]);
    await sql.unsafe(`delete from ${table('users')} where id=$1`, [state.userId]);
  });
  return state;
}
