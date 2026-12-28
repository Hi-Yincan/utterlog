import { contentResources, pluginActions, syncPlatforms, musicSources, musicAssets } from '../../app/shared/api/domains';
import { aiCommentActions, aiReadActions, aiWriteActions } from '../../app/start/src/backend/ai/actions';
import { matchPaths, signature, type Endpoint, type Handler } from './surface';

/** Expand closed dispatchers. IDs/slugs stay parameters. Never advertise a catch-all. */
export function expand(h: Handler): Handler[] {
  let paths = [h.path];
  const replace = (key: string, choices: readonly string[]) => {
    if (choices.length === 0) throw new Error(`缺少 ${key} 枚举：${signature(h)}`);
    paths = paths.flatMap(path => choices.map(value => path.replace(`{${key}}`, value)));
  };
  if (h.path.includes('{resource}')) replace('resource', contentResources);
  if (h.path.includes('{platform}') && !h.path.startsWith('/api/v1/music/')) replace('platform', syncPlatforms);
  if (h.path.includes('{flow}')) replace('flow', h.selectors.flow ?? []);
  if (h.path.includes('{action}')) {
    switch (h.path) {
      case '/api/v1/ai/{action}':
        replace('action', h.method === 'GET' ? aiReadActions : aiWriteActions);
        break;
      case '/api/v1/admin/ai-comments/{id}/{action}':
        replace('action', aiCommentActions);
        break;
      case '/api/v1/plugins/{id}/{action}':
        replace('action', pluginActions);
        break;
      case '/api/v1/backup/{action}':
        replace('action', h.method === 'DELETE' ? ['{filename}'] : h.selectors.action ?? []);
        break;
      default:
        replace('action', h.selectors.action ?? []);
    }
  }
  return paths.map(path => ({ ...h, path }));
}

export function operations(handlers: Handler[]) {
  const seen = new Set<string>();
  const result = handlers.flatMap(expand);
  for (const route of result) {
    const shape = signature(route).replace(/\{\w+\}/g, '{}');
    if (seen.has(shape)) throw new Error(`重复接口 ${shape}`);
    seen.add(shape);
  }
  return result.sort((a,b) => a.path === b.path
    ? 'GET POST PUT PATCH DELETE OPTIONS HEAD'.indexOf(a.method) - 'GET POST PUT PATCH DELETE OPTIONS HEAD'.indexOf(b.method)
    : a.path < b.path ? -1 : 1);
}

export function callMatches(routes: Handler[], call: Endpoint): Handler[] {
  const path = call.path;
  if (/^\/api\/v1\/admin\/sync\/\{\}\//.test(path)) {
    return syncPlatforms.flatMap(name => callMatches(routes, { ...call, path: path.replace('{}', name) }));
  }
  // TanStack matches the most specific path before looking at its methods.
  // E.g. PUT /music/search must not accidentally match PUT /music/{id}.
  const candidates = routes.filter(route => matchPaths(route.path, path));
  const slots = (route: Handler) => route.path.match(/\{\w+\}/g)?.length ?? 0;
  const best = Math.min(...candidates.map(slots));
  return candidates.filter(route => {
    if (call.method !== route.method || slots(route) !== best) return false;
    if (route.path.startsWith('/api/v1/music/proxy/')) {
      const [, , , , , platform, , , asset] = path.split('/');
      if (platform !== '{}' && platform !== 'qq' && !musicSources.some(name => name === platform?.toLowerCase())) return false;
      if (asset !== '{}' && !musicAssets.some(name => name === asset)) return false;
    }
    return true;
  });
}

export function linkCalls(routes: Handler[], calls: Endpoint[]) {
  const byOperation = new Map<string, Endpoint[]>();
  const missing: Endpoint[] = [];
  for (const call of calls) {
    const matches = callMatches(routes, call);
    if (!matches.length) missing.push(call);
    for (const route of matches) {
      const k = signature(route);
      const group = byOperation.get(k) || [];
      group.push(call);
      byOperation.set(k, group);
    }
  }
  return { byOperation, missing };
}
