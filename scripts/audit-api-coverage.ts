import { writeFileSync } from 'node:fs';
import { clientCalls, readHandlers, signature } from './api/surface';
import { linkCalls, operations } from './api/dispatch';
import { catalogue, buildEntries, privateDocument, type Entry } from './api/build';
import { accessLabels } from './api/registry';
import { readingDocument, publicFile, serialise } from './api/reading';
import { checkLayers, checkReferences, compareArtifacts } from './api/checks';

function find(entries: Entry[], search: string) {
  const matches = entries.filter(({ key, policy, spec }) =>
    [key, policy.summary, policy.domain, spec.operationId].join(' ').toLowerCase().includes(search.toLowerCase()));
  for (const e of matches) {
    console.log(`${e.key}  ${e.policy.summary} · ${accessLabels[e.policy.access]} · ${e.spec['x-contract-level']}`);
    console.log(`  实现 ${e.handler.file}:${e.handler.line}`);
    for (const c of e.calls) console.log(`  调用 ${c.file}:${c.line}`);
    if (!e.calls.length) console.log('  没有识别到静态调用，仍需核对 SSR、运行时 URL 和站外调用。');
  }
  if (!matches.length) console.log('没有匹配的操作。');
}

function audit(args: string[]) {
  const handlers = readHandlers();
  const routes = operations(handlers);
  const calls = clientCalls();
  const { byOperation, missing } = linkCalls(routes, calls);
  if (missing.length) {
    throw new Error('调用与服务端不匹配\n' + missing.map(c => `${signature(c)}  ${c.file}:${c.line}`).join('\n'));
  }
  const entries = buildEntries(routes, byOperation);
  if (args[0] === '--find') return find(entries, args.slice(1).join(' '));
  if (args.some(arg => arg !== '--write')) throw new Error('用法：bun run audit:api / api:generate / api:find <关键词>');
  const internal = privateDocument(entries);
  checkReferences(internal);
  checkReferences(readingDocument);
  checkLayers(entries);
  const outputs: Record<string, string> = {
    [publicFile]: serialise(readingDocument),
    'contracts/openapi.json': serialise(internal),
    'contracts/catalogue.md': catalogue(entries),
  };
  const stale = compareArtifacts(outputs, args.includes('--write'));
  for (const file of stale) writeFileSync(file, outputs[file]);
  console.log(`${handlers.length} 个路由处理器，展开为 ${routes.length} 项操作，${Object.keys(internal.paths).length} 个路径`);
  console.log(`${calls.length} 处静态调用，命中 ${byOperation.size} 项操作，未匹配 0 处`);
  console.log(`已列字段或传输协议 ${entries.length} 项，匿名阅读版 ${Object.keys(readingDocument.paths).length} 项`);
  console.log(stale.length ? '已更新 ' + stale.join('、') : '文档与源码一致');
}

try {
  audit(Bun.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
