/**
 * 内置页面开关（后台「页面」管理）。
 *
 * 每个内置页面在 ul_options 里对应一个 page_* 选项（足迹是 footprint_enabled）。
 * 后台页面的「启用」开关写的就是这些键；前台路由、菜单、sitemap 都用同一份
 * 映射判断页面是否可访问，避免各写一套口径。
 *
 * 注意：`/games` 没有后台开关，始终可用；`/goods` 的独立路由已下线，但好物
 * 板块仍嵌在关于页里，所以 page_goods 控制关于页中的好物板块是否展示。
 */
export const BUILTIN_PAGE_OPTION_KEYS = {
  '/about': 'page_about',
  '/coding': 'page_coding',
  '/moments': 'page_moments',
  '/guestbook': 'page_guestbook',
  '/archives': 'page_archives',
  '/music': 'page_music',
  '/movies': 'page_movies',
  '/films': 'page_films',
  '/books': 'page_books',
  '/goods': 'page_goods',
  '/feeds': 'page_feeds',
  '/links': 'page_links',
  '/albums': 'page_albums',
  '/footprints': 'footprint_enabled',
} as const;

export type BuiltinPagePath = keyof typeof BUILTIN_PAGE_OPTION_KEYS;

export type PageVisibilityOptions = Record<string, unknown> | undefined | null;

/** 除足迹（严格 true 才启用）外，缺省视为启用，与后台开关口径一致。 */
export function isBuiltinPageEnabled(path: BuiltinPagePath, options: PageVisibilityOptions): boolean {
  const raw = options?.[BUILTIN_PAGE_OPTION_KEYS[path]];
  const truthy = raw === true || raw === 'true';
  if (path === '/footprints') return truthy;
  return !(raw === false || raw === 'false');
}

export function builtinPageVisibility(options: PageVisibilityOptions): Record<BuiltinPagePath, boolean> {
  const result = {} as Record<BuiltinPagePath, boolean>;
  for (const path of Object.keys(BUILTIN_PAGE_OPTION_KEYS) as BuiltinPagePath[]) {
    result[path] = isBuiltinPageEnabled(path, options);
  }
  return result;
}

/**
 * 把菜单 / 站内路径归一到内置页面根路径。
 * 只认站内绝对路径（以 `/` 开头）；`/films/<slug>` 这类子页归到 `/films`。
 */
export function builtinPagePathForHref(href: string): BuiltinPagePath | null {
  const raw = String(href || '').trim();
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  const path = raw.split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/';
  if (path in BUILTIN_PAGE_OPTION_KEYS) return path as BuiltinPagePath;
  if (path === '/films' || path.startsWith('/films/')) return '/films';
  return null;
}

export function isBuiltinPagePathDisabled(href: string, options: PageVisibilityOptions): boolean {
  const page = builtinPagePathForHref(href);
  return page ? !isBuiltinPageEnabled(page, options) : false;
}

/** 过滤菜单里指向已关闭内置页面的条目（递归处理子菜单）。 */
export function filterMenuForVisibility<T extends { href?: string; children?: T[] }>(
  items: T[],
  options: PageVisibilityOptions,
): T[] {
  const out: T[] = [];
  for (const item of items) {
    if (item.href && isBuiltinPagePathDisabled(item.href, options)) continue;
    if (Array.isArray(item.children) && item.children.length > 0) {
      const children = filterMenuForVisibility(item.children, options);
      if (!children.length) continue;
      out.push({ ...item, children });
    } else {
      out.push(item);
    }
  }
  return out;
}
