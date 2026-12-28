'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import PostLink from '@/components/blog/PostLink';
import { useFocusTrap } from '@/components/ui/Modal';
import { usePathname } from '@/lib/navigation';
import { useThemeContext } from '@/lib/theme-context';
import { formatDateInTimeZone } from '@/lib/timezone';
import { postDateInput } from '@/lib/post-date';
import {
  MacIcon,
  excerptOf,
  useMacMode,
} from './macos-shared';

const API_BASE = '/api/v1';

export default function Header({
  sidebarOpen = false,
  onToggleSidebar,
  onOpenSearch,
}: {
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  onOpenSearch?: () => void;
}) {
  const pathname = usePathname();
  const { site, timeZone } = useThemeContext();
  const { mode, setMode } = useMacMode();

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  const siteName = site.title || 'Utterlog';
  const openSearch = useCallback(() => {
    onOpenSearch?.();
    setSearchOpen(true);
  }, [onOpenSearch]);

  useEffect(() => {
    setSearchOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        if (document.querySelector('[aria-modal="true"]') && !searchOpen) return;
        event.preventDefault();
        openSearch();
      } else if (event.key === 'Escape' && !event.isComposing) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openSearch, searchOpen]);

  useFocusTrap({ active: searchOpen, containerRef: modalRef, initialFocusRef: inputRef });

  useEffect(() => {
    const q = query.trim();
    setFailed(false);
    if (!searchOpen || q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(
          `${API_BASE}/posts?status=publish&per_page=8&search=${encodeURIComponent(q)}`,
          { signal: controller.signal },
        );
        if (!response.ok) throw new Error('Search request failed');
        const payload = await response.json();
        const list = Array.isArray(payload?.data) ? payload.data : (payload?.data?.posts || []);
        if (!controller.signal.aborted) setResults(Array.isArray(list) ? list : []);
      } catch {
        if (controller.signal.aborted) return;
        setResults([]);
        setFailed(true);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, searchOpen]);

  const submitSearch = useCallback((event?: React.FormEvent) => {
    event?.preventDefault();
    const q = query.trim();
    if (!q) return;
    setSearchOpen(false);
    window.location.href = `/search?q=${encodeURIComponent(q)}`;
  }, [query]);

  const modal = searchOpen && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={modalRef}
          className="mac-search-modal"
          role="dialog"
          aria-modal="true"
          aria-label="站内搜索"
        >
          <button
            type="button"
            className="mac-search-modal-overlay"
            aria-label="关闭搜索"
            tabIndex={-1}
            onClick={() => setSearchOpen(false)}
          />
          <div className="mac-search-modal-content">
            <div className="mac-search-modal-header">
              <form className="mac-search-box" onSubmit={submitSearch} role="search">
                <MacIcon name="search" className="mac-search-icon" />
                <input
                  ref={inputRef}
                  id="mac-modal-search-input"
                  type="search"
                  enterKeyHint="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索文章、关键词或标题…"
                  autoComplete="off"
                  aria-label="搜索文章"
                />
                <button
                  type="button"
                  className="mac-search-close"
                  aria-label="关闭搜索"
                  onClick={() => setSearchOpen(false)}
                >
                  取消
                </button>
              </form>
            </div>
            <div className="mac-search-results" aria-live="polite" aria-busy={searching}>
              {searching && <p className="mac-search-tip">搜索中…</p>}
              {!searching && query.trim().length < 2 && (
                <div className="mac-search-tips">
                  <p>输入至少两个字符开始搜索</p>
                  <p className="mac-search-shortcuts"><kbd>Enter</kbd> 查看全部结果 · <kbd>Esc</kbd> 关闭</p>
                </div>
              )}
              {failed && <p className="mac-search-tip">搜索暂时不可用，请稍后重试。</p>}
              {!failed && !searching && query.trim().length >= 2 && results.length === 0 && (
                <p className="mac-search-tip">没有找到相关文章</p>
              )}
              {!searching && results.map((post) => (
                <article key={post.id} className="mac-search-result">
                  <div className="mac-search-result-head">
                    <PostLink
                      post={post}
                      prefetch
                      className="mac-search-result-title"
                      onClick={() => setSearchOpen(false)}
                    >
                      {post.title}
                    </PostLink>
                    <time className="mac-search-result-date">
                      {formatDateInTimeZone(postDateInput(post), 'zh-CN', {
                        year: 'numeric', month: '2-digit', day: '2-digit',
                      }, timeZone || 'Asia/Shanghai')}
                    </time>
                  </div>
                  {excerptOf(post, 150) && (
                    <p className="mac-search-result-desc">{excerptOf(post, 150)}</p>
                  )}
                </article>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <header className="mac-toolbar">
        <div className="mac-lights" aria-hidden="true"><i /><i /><i /></div>
        <button
          type="button"
          className="mac-menu-toggle"
          aria-controls="site-nav"
          aria-expanded={sidebarOpen}
          aria-label={sidebarOpen ? '关闭侧边栏' : '打开侧边栏'}
          onClick={onToggleSidebar}
        >
          <MacIcon name="sidebar" size={21} />
        </button>

        <div className="mac-caption">{siteName}</div>

        <button
          type="button"
          className="mac-tool-btn mac-theme-toggle"
          title={mode === 'dark' ? '配色：深色（点击切换到浅色）' : '配色：浅色（点击切换到深色）'}
          aria-label={mode === 'dark' ? '当前深色，点击切换到浅色' : '当前浅色，点击切换到深色'}
          onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}
        >
          <MacIcon name={mode === 'dark' ? 'moon' : 'sun'} size={18} />
        </button>

        <button
          type="button"
          className="mac-find"
          aria-label="搜索文章"
          aria-haspopup="dialog"
          aria-expanded={searchOpen}
          onClick={openSearch}
        >
          <MacIcon name="search" />
          <span>搜索文章</span>
          <kbd>⌘ K</kbd>
        </button>
      </header>
      {modal}
    </>
  );
}
