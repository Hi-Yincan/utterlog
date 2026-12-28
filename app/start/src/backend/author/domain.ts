import { createHash } from 'node:crypto';
import { type z } from 'zod';
import { authorId } from '../../../../shared/api/author';

export class AuthorError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}
export function reject(status: number, code: string, message: string): never {
  throw new AuthorError(status, code, message);
}
export function missing(): never {
  return reject(404, 'NOT_FOUND', '内容不存在或不可访问');
}
export function stale(): never {
  return reject(412, 'VERSION_CHANGED', '有新版，已保留当前内容。请先核对两个版本。');
}
export function invalid(): never {
  return reject(400, 'INVALID_INPUT', '请求字段或内容格式不正确');
}
export function parse<T extends z.ZodType>(schema: T, raw: unknown): z.infer<T> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) invalid();
  return parsed.data;
}
export function uuid(raw: unknown): string {
  return parse(authorId, raw).toLowerCase();
}
export function sha256(value: string) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
// Normalized request objects have no cyclic references. Sort key order, never array order.
export function digest(value: unknown) {
  return sha256(JSON.stringify(value, (_k, v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]]));
  }));
}
export const isWrite = (method: string) => !['GET', 'HEAD'].includes(method);
export const maxDocumentBytes = 1_800_000;
