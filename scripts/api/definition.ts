import { array, boolean, integer, jsonResponse, object, string, type Parameters, type Schema } from './openapi';

type Wire = { data: Schema; paginated?: boolean; responses?: never } |
  { responses: Record<string, Schema>; data?: never; paginated?: never };
export type Detail = Wire & {
  body?: Schema;
  form?: Schema;
  request?: Schema;
  params?: Parameters;
  errors?: number[];
  note?: string;
  security?: Record<string, never[]>[];
};
export const details = new Map<string, Detail>();

export function add(key: string, detail: Detail) {
  const signature = key.includes(' /api/') ? key : key.replace(' /', ' /api/v1/');
  if (details.has(signature)) throw new Error('重复的字段定义 ' + signature);
  if ([detail.body, detail.form, detail.request].filter(Boolean).length > 1) throw new Error('重复的请求体 ' + signature);
  details.set(signature, detail);
}

export const none = { type: 'null' };
export const id = object({ id: integer });
export const ok = object({ ok: boolean });
export const textList = array(string);
export const number = { type: 'number' };
export const file = { type: 'string', format: 'binary' };
export const loose = (properties: Record<string, Schema>) => object(properties, []);
export const choice = (...values: string[]) => ({ type: 'string', enum: values });
export const fields = (names: string[], schema: Schema = string) => Object.fromEntries(names.map(name => [name, schema]));
export function param(name: string, description: string, schema: Schema = string, required = false, location: Parameters[number]['in'] = 'query'): Parameters[number] {
  return { name, description, required, schema, in: location };
}
export const paging = [param('page', '页码，从 1 开始', integer), param('per_page', '每页数量', integer)];
export function response(type: string, description: string, schema: Schema = string) {
  return { description, content: { [type]: { schema } } };
}
export const html = (description: string) => response('text/html', description);
export const raw = (schema: Schema) => jsonResponse('成功', schema);
export const multipart = (schema: Schema) => ({ required: true, content: { 'multipart/form-data': { schema } } });
