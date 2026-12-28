import type { Entry } from './build';
import { read } from './surface';

/** Catch missing local schema references and accidental imports of remote definitions in CI. */
export function checkReferences(doc: unknown) {
  const walk = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if ('$ref' in value) {
      const ref = String(value.$ref);
      if (!ref.startsWith('#/')) throw new Error('禁止外部契约依赖 ' + ref);
      let target = doc;
      for (const key of ref.slice(2).split('/')) {
        if (!target || typeof target !== 'object' || !Object.hasOwn(target, key)) throw new Error('引用不存在 ' + ref);
        target = (target as Record<string, unknown>)[key];
      }
    }
    Object.values(value).forEach(walk);
  };
  walk(doc);
}

export function checkLayers(entries: Entry[]) {
  for (const file of new Set(entries.map(e => e.handler.file))) {
    const code = read(file);
    if (/from\s+['"][^'"]*\/db\/(?:client|helpers)['"]/.test(code) || /\bsql\s*`/.test(code)) {
      throw new Error(file + '：HTTP 路由不应直接执行数据库查询，请放到业务模块。');
    }
  }
  for (const root of ['app/start/src/routes/api-docs', 'app/start/src/web', 'app/start/src/components', 'app/shared/api']) {
    for (const file of new Bun.Glob(root + '/**/*.{ts,tsx}').scanSync('.')) {
      if (/(?:from\s+|import\s*\(\s*)['"][^'"]*\/(?:contracts|scripts\/api)\//.test(read(file))) {
        throw new Error(file + '：前端不得依赖内部契约目录或生成器。');
      }
    }
  }
}

export function compareArtifacts(files: Record<string, string>, write: boolean) {
  const stale = [];
  for (const [file, source] of Object.entries(files)) {
    let actual = '';
    try { actual = read(file); } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (actual !== source) stale.push(file);
  }
  if (stale.length && !write) throw new Error('文档未同步，请运行 bun run api:generate\n' + stale.join('\n'));
  return stale;
}
