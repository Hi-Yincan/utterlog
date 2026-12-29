import { parse } from '@babel/parser';
import { readFileSync } from 'node:fs';

type Statement = ReturnType<typeof parse>['program']['body'][number];
type Expression = Extract<Statement, { type: 'ExpressionStatement' }>['expression'];
type Call = Extract<Expression, { type: 'CallExpression' }>;
type ObjectExpr = Extract<Expression, { type: 'ObjectExpression' }>;

export interface Endpoint {
  method: string;
  path: string;
  file: string;
  line: number;
}

export interface Handler extends Endpoint {
  admin: boolean;
  selectors: Record<string, string[]>;
}

export const routeRoot = 'app/start/src/routes/api/';
export const read = (file: string) => readFileSync(file, 'utf8');
export const signature = ({ method, path }: Pick<Endpoint, 'method' | 'path'>) => `${method} ${path}`;

function program(text: string, filename: string) {
  return parse(text, {
    sourceFilename: filename, sourceType: 'module', attachComment: false,
    plugins: filename.endsWith('tsx') ? ['typescript', 'jsx'] : ['typescript'],
  }).program;
}

function key(node: { type: string; name?: string; value?: unknown }) {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'StringLiteral') return String(node.value);
}

function value(node: Expression | undefined, name: string) {
  if (node?.type !== 'ObjectExpression') return undefined;
  for (const p of node.properties) {
    if (p.type === 'ObjectProperty' && !p.computed && key(p.key) === name) return p.value;
  }
}

function objectField(obj: Expression | undefined, name: string): ObjectExpr | undefined {
  const child = value(obj, name);
  return child?.type === 'ObjectExpression' ? child : undefined;
}

/** Parse the actual exported route, never execute a server module during an audit. */
export function parseHandlerFile(file: string, text: string): Handler[] {
  const error = () => new Error(`${file}: 不能解析 Route.server.handlers，请为新声明方式补测试`);
  for (const item of program(text, file).body) {
    if (item.type !== 'ExportNamedDeclaration' || item.declaration?.type !== 'VariableDeclaration') continue;
    for (const d of item.declaration.declarations) {
      if (d.id.type !== 'Identifier' || d.id.name !== 'Route') continue;
      const init = d.init;
      if (init?.type !== 'CallExpression' || init.callee.type !== 'CallExpression'
        || init.callee.callee.type !== 'Identifier' || init.callee.callee.name !== 'createFileRoute') throw error();
      const id = init.callee.arguments[0];
      const params = init.arguments[0];
      if (id?.type !== 'StringLiteral' || params?.type !== 'ObjectExpression') throw error();
      const path = id.value.replace(/\/$/, '').replace(/\$(\w+)/g, '{$1}');
      const handlers = objectField(objectField(params, 'server'), 'handlers');
      if (!handlers?.properties.length) throw error();
      return handlers.properties.map(p => {
        if (p.type === 'SpreadElement' || p.computed) throw error();
        const method = key(p.key);
        if (!method || !/^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(method)) throw error();
        const selectors: Record<string, string[]> = {};
        let admin = false;
        visitNodes(p, node => {
          if (node.type === 'BinaryExpression' && node.operator === '===') {
            const { left, right } = node;
            if (left.type === 'MemberExpression' && !left.computed && left.object.type === 'Identifier'
                && left.object.name === 'params' && left.property.type === 'Identifier' && right.type === 'StringLiteral') {
              const choices = (selectors[left.property.name] ??= []);
              if (!choices.includes(right.value)) choices.push(right.value);
            }
          }
          if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'withAdmin') admin = true;
        });
        return { file, line: p.loc!.start.line, path, method, selectors, admin };
      });
    }
  }
  throw error();
}

export function readHandlers(): Handler[] {
  const files = [...new Bun.Glob(routeRoot + '**/*.{ts,tsx}').scanSync('.')].sort();
  if (!files.length) throw new Error('请从仓库根目录运行。');
  return files.flatMap(file => parseHandlerFile(file, read(file))).filter(r => r.path !== '/api/$');
}

export function matchPaths(pattern: string, input: string) {
  const parts = pattern.split('/');
  const value = input.split('/');
  return parts.length === value.length && parts.every((p, i) =>
    p === value[i] || (/^\{\w+\}$/.test(p) && value[i] !== ''));
}

// Iterating an AST keeps comments, TS generics and adjacent fetch options out of the results.
type Declaration = Extract<Statement, { type: 'VariableDeclaration' }>['declarations'][number];
type Visited = Call | Declaration | Extract<Expression, { type: 'BinaryExpression' }>;
function visitNodes(node: unknown, visit: (node: Visited) => void) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) visitNodes(item, visit);
    return;
  }
  if (!('type' in node)) return;
  if (node.type === 'CallExpression' || node.type === 'VariableDeclarator' || node.type === 'BinaryExpression') visit(node as Visited);
  for (const child of Object.values(node)) visitNodes(child, visit);
}

const baseVariables = new Set(['API', 'API_BASE', 'MUSIC_API', 'apiBase', 'API_URL', 'BASE_URL', 'url']);

function literal(node: Call['arguments'][number] | null | undefined, bases: Map<string, string>): string | undefined {
  if (node?.type === 'StringLiteral') return node.value;
  if (node?.type === 'Identifier') return bases.get(node.name);
  if (node?.type === 'BinaryExpression' && node.operator === '+' && node.left.type !== 'PrivateName') {
    const prefix = literal(node.left, bases);
    return prefix ? prefix + (literal(node.right, bases) ?? '{}') : undefined;
  }
  if (node?.type !== 'TemplateLiteral') return;
  let path = node.quasis[0]!.value.raw;
  for (let i = 0; i < node.expressions.length; i++) {
    // Anything after ? belongs to the query. Conditional query suffixes are not route parameters.
    if (path.includes('?')) break;
    const part = node.expressions[i]!;
    if (part.type === 'ConditionalExpression' && part.alternate.type === 'StringLiteral' && !part.alternate.value
        && (part.consequent.type === 'TemplateLiteral' && part.consequent.quasis[0]?.value.raw.startsWith('?')
          || part.consequent.type === 'StringLiteral' && part.consequent.value.startsWith('?'))) break;
    if (!path && part.type === 'Identifier' && bases.has(part.name)) path = bases.get(part.name)!;
    else if (part.type === 'StringLiteral') path += part.value;
    else path += '{}';
    path += node.quasis[i + 1]!.value.raw;
  }
  return path;
}

export function parseCalls(file: string, text: string) {
  const calls: Endpoint[] = [];
  const bases = new Map<string, string>();
  visitNodes(program(text, file), call => {
    if (call.type === 'VariableDeclarator') {
      if (call.id.type === 'Identifier' && baseVariables.has(call.id.name)) {
        const init = call.init;
        const base = init?.type === 'CallExpression' && init.callee.type === 'Identifier' && init.callee.name === 'publicApiBase'
          ? '/api/v1' : literal(init, bases);
        if (base) bases.set(call.id.name, base);
      }
      return;
    }
    if (call.type !== 'CallExpression') return;
    const c = call.callee;
    const [first, second] = call.arguments;
    const raw = literal(first, bases);
    if (!raw || /^(?:https?:)?\/\//i.test(raw) || raw === '/api/v1{}') return;
    let method: string;
    let path = raw.split(/[?#]/)[0]!.replace(/\/$/, '');
    if (c.type === 'MemberExpression' && c.object.type === 'Identifier'
        && ['api','axios'].includes(c.object.name) && c.property.type === 'Identifier'
        && /^(get|post|put|patch|delete|head|options)$/.test(c.property.name)) {
      method = c.property.name.toUpperCase();
      if (!path.startsWith('/api/')) path = '/api/v1' + path;
    } else if (file.endsWith('/author/client.ts') && c.type === 'MemberExpression'
        && c.object.type === 'ThisExpression' && c.property.type === 'Identifier'
        && ['send','json','submit'].includes(c.property.name)) {
      path = '/api/v1/author/' + path;
      const option = second?.type === 'ObjectExpression' ? value(second, 'method') : undefined;
      method = option ? (option.type === 'StringLiteral' ? option.value.toUpperCase() : '?') : second && second.type !== 'ObjectExpression' ? '?' : 'GET';
    } else if (c.type === 'Identifier' && (
      c.name === 'fetch' && path.startsWith('/api/')
      || c.name === 'apiCall' && file.endsWith('/install/InstallPage.tsx')
    )) {
      if (c.name === 'apiCall') path = '/api/v1' + path;
      const option = second?.type === 'ObjectExpression' ? value(second, 'method') : undefined;
      method = option ? (option.type === 'StringLiteral' ? option.value.toUpperCase() : '?') : 'GET';
    } else return;
    calls.push({ method, path, file, line: call.loc!.start.line });
  });
  return calls;
}

// Flutter only dispatches members of this enum. Fail closed on unfamiliar forms
// so renaming a route cannot silently remove the client from the inventory.
export function parseNativeCalls(file: string, text: string): Endpoint[] {
  const body = /\benum Endpoint\s*\{([^;]*);/.exec(text);
  if (!body?.[1]) throw new Error(file + ' 缺少原生接口清单');
  const rows = body[1].split('\n');
  const start = text.slice(0, body.index).split('\n').length;
  const calls: Endpoint[] = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]!.trim();
    if (!row || row.startsWith('//')) continue;
    const match = /^[A-Za-z]\w*\('(GET|POST|PUT|DELETE)', '([a-zA-Z0-9_{}/-]+)'\),?$/.exec(row);
    if (!match) throw new Error(`${file}:${start+index} 无法识别 Flutter 接口`);
    calls.push({file, line:start+index, method:match[1]!, path:'/api/v1/author/'+match[2]});
  }
  if (!calls.length || new Set(calls.map(signature)).size !== calls.length) throw new Error(file + ' 原生接口清单为空或重复');
  return calls;
}

export function clientCalls() {
  const native = 'app/author/lib/api/endpoints.dart';
  const calls = parseNativeCalls(native, read(native));
  for (const root of ['app/admin/src', 'app/shared', 'app/start/src/lib', 'app/start/src/routes', 'app/start/src/web', 'app/start/src/components']) {
    for (const file of [...new Bun.Glob(root + '/**/*.{ts,tsx}').scanSync('.')].sort()) {
      if (file.startsWith(routeRoot)) continue;
      const source = read(file);
      if (/\b(?:axios|api|fetch)\b/.test(source)) calls.push(...parseCalls(file, source));
    }
  }
  return calls;
}
