'use client';

/**
 * MacOS窗口 · 共享工具层
 *
 * 视觉参考 zishu.me 的 macOS 窗口风格：桌面底色 + 圆角窗口、
 * 左侧会话侧栏（红黄绿三色灯）、顶部 54px 工具栏、右侧可滚动内容区、
 * 系统字体与浅色 / 深色两套配色。
 *
 * 深色模式不能用 data-theme（已被主题名占用），改用 data-macos-mode，
 * 并由样式表补 prefers-color-scheme 兜底，避免首屏闪浅色。
 * 主题所有 class 统一带 `mac-` 前缀。
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { datePartsInTimeZone } from '@/lib/timezone';
import { postDateInput } from '@/lib/post-date';

/* ═══ 深浅模式状态机 ═══════════════════════════════════════════════ */

export type MacMode = 'light' | 'dark';

export const MAC_MODE_KEY = 'macos-mode';
export const MAC_MODE_ATTR = 'macosMode';
const MAC_MODE_EVENT = 'macos-mode-change';

export function applyMacMode(mode: MacMode) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset[MAC_MODE_ATTR] = mode;
}

function systemMacMode(): MacMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** 本地深浅偏好：只有浅色 / 深色两档，首次来访按浏览器深浅给个初始值。 */
export function useMacMode() {
  const [mode, setModeState] = useState<MacMode>('light');

  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(MAC_MODE_KEY);
    } catch {
      saved = null;
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const followSystem = () => {
      if (saved === 'light' || saved === 'dark') return;
      const next = systemMacMode();
      setModeState(next);
      applyMacMode(next);
    };
    const next: MacMode = saved === 'light' || saved === 'dark' ? saved : systemMacMode();
    setModeState(next);
    applyMacMode(next);
    const syncMode = (event: Event) => {
      const changed = (event as CustomEvent<MacMode>).detail;
      if (changed === 'light' || changed === 'dark') {
        saved = changed;
        setModeState(changed);
      }
    };
    const syncStorage = (event: StorageEvent) => {
      if (event.key !== MAC_MODE_KEY && event.key !== null) return;
      saved = event.newValue;
      const changed: MacMode = event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : systemMacMode();
      setModeState(changed);
      applyMacMode(changed);
    };
    media.addEventListener('change', followSystem);
    window.addEventListener(MAC_MODE_EVENT, syncMode);
    window.addEventListener('storage', syncStorage);
    return () => {
      media.removeEventListener('change', followSystem);
      window.removeEventListener(MAC_MODE_EVENT, syncMode);
      window.removeEventListener('storage', syncStorage);
    };
  }, []);

  const setMode = useCallback((next: MacMode) => {
    setModeState(next);
    applyMacMode(next);
    try {
      window.localStorage.setItem(MAC_MODE_KEY, next);
    } catch {
      /* 隐私模式下 localStorage 可能抛错，忽略即可 */
    }
    window.dispatchEvent(new CustomEvent(MAC_MODE_EVENT, { detail: next }));
  }, []);

  return { mode, setMode };
}

/* ═══ 线条图标（24px 描边，参考 zishu.me） ══════════════════════════ */

const ICON_PATHS: Record<string, ReactNode> = {
  home: <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" />,
  article: <><path d="M14 3H5v18h14V8Z" /><path d="M14 3v5h5M8 12h8M8 16h6" /></>,
  calendar: <><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M7 2v4M17 2v4M3 10h18M7 14h3M14 14h3M7 17h3" /></>,
  moments: <><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-1 2V11.5a9 9 0 0 1 18 0Z" /><path d="M8 11.5h.1m3.9 0h.1m3.9 0h.1" strokeWidth="2.4" /></>,
  message: <><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-1 2V11.5a9 9 0 0 1 18 0Z" /><path d="M7 11h10M7 15h6" /></>,
  folder: <><path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /><path d="M3 9h18" /></>,
  tag: <><path d="M3 3h8l10 10-8 8L3 11Z" /><circle cx="7.5" cy="7.5" r="1" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>,
  user: <><circle cx="12" cy="7" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
  rss: <><path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16" /><circle cx="5" cy="19" r="1" /></>,
  music: <><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>,
  images: <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></>,
  pin: <><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
  dice: <><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1" /><circle cx="16" cy="16" r="1" /><circle cx="12" cy="12" r="1" /></>,
  code: <><path d="M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18" /></>,
  terminal: <><path d="M4 6l6 6-6 6M13 18h7" /></>,
  layers: <><path d="M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5" /></>,
  sparkle: <><path d="M10 3Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 3Z" /><path d="M19 2v6m-3-3h6" /></>,
  essay: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" /><path d="M8 7h8M8 11h5" /></>,
  video: <><path d="M3 5h18v14H3zM10 9l5 3-5 3z" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  moon: <path d="M20.9 13a9 9 0 1 1-9.9-9.9A7 7 0 0 0 20.9 13Z" />,
  desktop: <><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" /></>,
  close: <path d="M18 6 6 18M6 6l12 12" />,
  sidebar: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M6 8h.01M6 12h.01" /></>,
  'arrow-left': <path d="M19 12H5m7 7-7-7 7-7" />,
  'arrow-right': <path d="M5 12h14m-7-7 7 7-7 7" />,
  'arrow-up-right': <path d="M7 17 17 7M7 7h10v10" />,
  external: <path d="M7 17 17 7M7 7h10v10" />,
  'chevron-left': <path d="m15 18-6-6 6-6" />,
  'chevron-right': <path d="m9 18 6-6-6-6" />,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></>,
  comment: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  homePage: <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" />,
  refresh: <><path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 4v5h-5" /></>,
  books: <><path d="M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2Z" /><path d="M8 3v18M4 8h4" /></>,
  grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  fire: <path d="M12 2c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 1.5.8 2.5 2 2.5 0-3-1-5.5 1-8Z" />,
};

export function MacIcon({ name, size = 17, className = '' }: { name: string; size?: number; className?: string }) {
  const body = ICON_PATHS[name] || ICON_PATHS.article;
  return (
    <svg
      className={`mac-icon${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {body}
    </svg>
  );
}

/* ═══ 文本与日期 ═══════════════════════════════════════════════════ */

export function plainText(value?: string | null) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#*`>\-\[\]()!~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function excerptOf(post: any, max = 120) {
  const raw = post?.ai_summary || post?.excerpt || post?.content || '';
  const text = plainText(raw);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export interface MonthGroup {
  year: number;
  month: number;
  label: string;
  posts: any[];
}

/** 按站点时区把文章归到「年 / 月」分组，新的在前。 */
export function groupPostsByMonth(posts: any[], timeZone: string): MonthGroup[] {
  const groups = new Map<string, MonthGroup>();
  for (const post of posts) {
    const { year, month } = datePartsInTimeZone(postDateInput(post), timeZone);
    if (!year || !month) continue;
    const key = `${year}-${String(month).padStart(2, '0')}`;
    let group = groups.get(key);
    if (!group) {
      group = { year, month, label: `${year}年${month}月`, posts: [] };
      groups.set(key, group);
    }
    group.posts.push(post);
  }
  return Array.from(groups.values()).sort((a, b) => (b.year - a.year) || (b.month - a.month));
}

export interface YearGroup {
  year: number;
  months: MonthGroup[];
}

export function groupPostsByYearMonth(posts: any[], timeZone: string): YearGroup[] {
  const months = groupPostsByMonth(posts, timeZone);
  const byYear = new Map<number, MonthGroup[]>();
  for (const month of months) {
    if (!byYear.has(month.year)) byYear.set(month.year, []);
    byYear.get(month.year)!.push(month);
  }
  return Array.from(byYear.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([year, monthGroups]) => ({ year, months: monthGroups }));
}

/* ═══ 分类色调（参考 zishu.me 的文章图标） ══════════════════════════ */

export interface PostTone {
  key: 'layers' | 'terminal' | 'code' | 'essay' | 'sparkle' | 'video';
  icon: string;
}

export function postTone(post: any): PostTone {
  const texts = [
    ...(post?.categories || []).map((cat: any) => `${cat?.name || ''} ${cat?.slug || ''}`),
    post?.title || '',
  ].join(' ').toLowerCase();

  if (/视频|影片|影视|video|film|movie/.test(texts)) return { key: 'video', icon: 'video' };
  if (/代码|编程|技术|code|dev|tech|前端|后端|react|typescript|linux|git/.test(texts)) return { key: 'code', icon: 'code' };
  if (/终端|工具|运维|shell|cli|server|部署/.test(texts)) return { key: 'terminal', icon: 'terminal' };
  if (/随笔|生活|日记|心情|essay|life|note|感悟/.test(texts)) return { key: 'essay', icon: 'essay' };
  if (/设计|灵感|创意|AI|ai|灵感|sparkle|design|art/.test(texts)) return { key: 'sparkle', icon: 'sparkle' };
  return { key: 'layers', icon: 'layers' };
}

export function postDisplayDate(post: any) {
  return postDateInput(post);
}

/* ═══ 导航菜单图标 ══════════════════════════════════════════════════ */

export function iconForHref(href = '', label = '') {
  const text = `${href} ${label}`.toLowerCase();
  if (href === '/' || /首页|home/.test(text)) return 'home';
  if (/archives|归档/.test(text)) return 'books';
  if (/moments|说说/.test(text)) return 'moments';
  if (/guestbook|留言/.test(text)) return 'message';
  if (/categories|分类/.test(text)) return 'folder';
  if (/tags|标签/.test(text)) return 'tag';
  if (/links|友链|friend/.test(text)) return 'link';
  if (/feeds|订阅|rss/.test(text)) return 'rss';
  if (/music|音乐/.test(text)) return 'music';
  if (/albums|相册/.test(text)) return 'images';
  if (/footprints|足迹|map|地图/.test(text)) return 'pin';
  if (/dashboard|面板/.test(text)) return 'desktop';
  if (/about|关于/.test(text)) return 'user';
  if (/coding|code|github/.test(text)) return 'code';
  if (/文章|blog|posts/.test(text)) return 'article';
  return 'article';
}
