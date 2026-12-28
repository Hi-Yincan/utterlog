import { z } from 'zod';

export type Schema = Record<string, unknown>;
export type Parameters = Array<{
  in: 'path' | 'query' | 'header' | 'cookie';
  name: string;
  required: boolean;
  description: string;
  schema: Schema;
  example?: unknown;
}>;

export const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
export const array = (items: Schema) => ({ type: 'array', items });
export function object(properties: Record<string, Schema>, required = Object.keys(properties)) {
  return { type: 'object', properties, ...(required.length ? { required } : {}) };
}
export const integer = { type: 'integer' };
export const string = { type: 'string' };
export const boolean = { type: 'boolean' };
export const nullable = (type: 'string' | 'integer' | 'boolean') => ({ type: [type, 'null'] });

/** OpenAPI 3.1 accepts the JSON Schema 2020-12 produced by Zod. Document the wire input, before transforms. */
export function inputSchema(input: z.ZodType): Schema {
  const { $schema, ...schema } = z.toJSONSchema(input, { io: 'input', target: 'draft-2020-12' });
  return schema;
}

export function query(input: z.ZodObject, examples: Record<string, unknown> = {}): Parameters {
  const schema = inputSchema(input);
  return Object.entries(schema.properties as Record<string, Schema>).map(([name, field]) => ({
    name, in: 'query', required: Array.isArray(schema.required) && schema.required.includes(name),
    description: String(field.description || ''), schema: field,
    ...(name in examples ? { example: examples[name] } : {}),
  }));
}

export function pathParam(name: string, description: string, example?: string | number): Parameters[number] {
  return {
    name, in: 'path', required: true, description,
    schema: typeof example === 'number' ? { type: 'integer', minimum: 1 } : { type: 'string', minLength: 1 },
    ...(example === undefined ? {} : { example }),
  };
}

const meta = {
  request_id: { type: 'string', description: '本次请求的标识' },
  timestamp: { type: 'string', format: 'date-time', description: '响应生成时间（UTC）' },
};
export const envelopeSchemas = {
  Meta: object(meta),
  PageMeta: object({
    ...meta, total: integer, page: integer, per_page: integer, total_pages: integer, has_more: boolean,
  }),
  ApiError: object({
    success: { type: 'boolean', const: false },
    error: object({ code: string, message: string }), meta: ref('Meta'),
  }),
};

export function success(data: Schema, pagination: 'page' | 'optional' | 'none' = 'none') {
  // Meta allows extra fields. In selector mode, pagination is either fully present or absent.
  const meta = pagination === 'optional'
    ? { oneOf: [ref('PageMeta'), { allOf: [ref('Meta'), { not: { required: ['page'] } }] }] }
    : ref(pagination === 'page' ? 'PageMeta' : 'Meta');
  return object({ success: { type: 'boolean', const: true }, data, meta });
}

export function jsonResponse(description: string, schema: Schema, example?: unknown) {
  return { description, content: { 'application/json': { schema, ...(example === undefined ? {} : { example }) } } };
}

export function jsonBody(schema: Schema, required = true) {
  return { required, content: { 'application/json': { schema } } };
}
