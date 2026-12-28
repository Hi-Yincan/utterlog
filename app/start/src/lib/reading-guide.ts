import reading from '@shared/api/reading.openapi.json';

interface Field {
  name: string;
  in: string;
  description: string;
  schema: { type: string; enum?: string[] };
  example?: string | number;
}
interface Operation {
  operationId: string;
  summary: string;
  description: string;
  tags: string[];
  parameters: Field[];
  responses: Record<string, {
    description: string;
    content: { 'application/json': { example: { meta: { request_id: string; has_more?: boolean } } } };
  }>;
}
// The public schema uses one local reference per data object or array item.
function responseShape(get: (typeof reading.paths)[keyof typeof reading.paths]['get']) {
  const data = get.responses['200'].content['application/json'].schema.properties.data;
  const ref = 'items' in data ? data.items.$ref : data.$ref;
  const resource = Object.entries(reading.components.schemas)
    .find(([name]) => ref === `#/components/schemas/${name}`)?.[1];
  if (!resource) throw new Error(`Unresolved reading schema: ${ref}`);
  const fields = Object.entries(resource.properties).map(([name, schema]) => ({
    name,
    type: Array.isArray(schema.type) ? schema.type.join(' | ') : schema.type,
    description: 'description' in schema ? schema.description : '',
    optional: !resource.required.includes(name),
  }));
  return { location: 'items' in data ? 'data[]' : 'data', fields };
}

export interface ReadingEntry extends Operation {
  path: string;
  result: ReturnType<typeof responseShape>;
}

export const entries: ReadingEntry[] = Object.entries(reading.paths).map(([path, { get }]) =>
  ({ ...get, path, result: responseShape(get) }));
export const sections = reading.tags.map(({ name }) => ({
  name, items: entries.filter(entry => entry.tags.includes(name)),
}));

export function examplePath(entry: ReadingEntry) {
  let path = entry.path;
  const params = new URLSearchParams();
  for (const field of entry.parameters) {
    if (field.example === undefined) continue;
    if (field.in === 'path') path = path.replace(`{${field.name}}`, encodeURIComponent(field.example));
    else params.set(field.name, String(field.example));
  }
  return path + (params.size ? '?' + params : '');
}

export function siteOrigin(url: string) {
  try {
    const site = new URL(url);
    if (site.protocol === 'https:' || site.protocol === 'http:') return site.origin;
  } catch { /* An unconfigured site falls back to the current browser origin after hydration. */ }
  return '';
}

export function requestExample(entry: ReadingEntry, origin: string, language: string) {
  const path = examplePath(entry);
  if (language === 'JavaScript') {
    return `const response = await fetch('${path}', {
  credentials: 'omit'
});
if (!response.ok) throw new Error(String(response.status));
const { data, meta } = await response.json();
console.log(data, meta);`;
  }
  return `curl -fsS '${origin}${path}'`;
}
