'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from '@/components/AppLink';
import PostLink from '@/components/blog/PostLink';
import { useThemeContext } from '@/lib/theme-context';
import { formatDateInTimeZone, formatMonthDayInTimeZone, resolveSiteTimeZone } from '@/lib/timezone';
import {
  MacIcon,
  groupPostsByMonth,
  postDisplayDate,
  postTone,
} from './macos-shared';

const API = '/api/v1';

interface FilteredState {
  posts: any[];
  page: number;
  totalPages: number;
}

export function PostRows({ posts, timeZone }: { posts: any[]; timeZone: string }) {
  return (
    <ul className="mac-post-rows">
      {posts.map((post) => {
        const tone = postTone(post);
        const date = postDisplayDate(post);
        return (
          <li className="mac-post-row" key={post.id}>
            <PostLink post={post} prefetch className="mac-post-row-link" title={post.title}>
              <span className={`mac-post-icon mac-tone-${tone.key}`} aria-hidden="true">
                <MacIcon name={tone.icon} size={16} />
              </span>
              <b>{post.title}</b>
              <time
                dateTime={String(date)}
                title={formatDateInTimeZone(date, 'zh-CN', {
                  year: 'numeric', month: 'long', day: 'numeric',
                }, timeZone)}
              >
                {formatMonthDayInTimeZone(date, timeZone)}
              </time>
            </PostLink>
          </li>
        );
      })}
    </ul>
  );
}

export default function HomePage({
  posts = [],
  page = 1,
  totalPages = 1,
  categories: serverCategories = [],
  perPage = 10,
}: {
  posts?: any[];
  page?: number;
  totalPages?: number;
  categories?: any[];
  archiveStats?: any;
  latestMoment?: any;
  latestComments?: any[];
  perPage?: number;
}) {
  const ctx = useThemeContext();
  const categories = serverCategories.length ? serverCategories : ctx.categories;
  const timeZone = ctx.timeZone || resolveSiteTimeZone(ctx.options);

  const [active, setActive] = useState<number | 'all'>('all');
  const [filtered, setFiltered] = useState<FilteredState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const requestId = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // 分类结果按「分类 + 页码」缓存；悬停/聚焦按钮时提前请求，点击即命中。
  const categoryCache = useRef(new Map<string, FilteredState>());
  const categoryRequests = useRef(new Map<string, Promise<FilteredState>>());

  useEffect(() => {
    requestId.current += 1;
    setActive('all');
    setFiltered(null);
    setLoading(false);
    setError(false);
  }, [page]);

  // 有文章的正式分类都显示；默认分类只在有文章时出现，避免首页多出一个
  // 「默认分类」按钮；其它新建的空分类（比如还在准备的 HGC）也要能看到。
  const visibleCategories = useMemo(
    () => categories.filter((category: any) => {
      if (Number(category.count) > 0) return true;
      return String(category.slug || '').toLowerCase() !== 'default';
    }),
    [categories],
  );

  const fetchCategory = useCallback((categoryId: number, pageNumber: number): Promise<FilteredState> => {
    const key = `${categoryId}:${pageNumber}`;
    const cached = categoryCache.current.get(key);
    if (cached) return Promise.resolve(cached);
    const pending = categoryRequests.current.get(key);
    if (pending) return pending;
    const params = new URLSearchParams({
      type: 'post',
      status: 'publish',
      page: String(pageNumber),
      per_page: String(perPage || 10),
      category_id: String(categoryId),
    });
    const request = fetch(`${API}/posts?${params}`, { credentials: 'omit' })
      .then(async (response) => {
        if (!response.ok) throw new Error('request failed');
        const payload = await response.json();
        if (!payload?.success || !Array.isArray(payload.data)) throw new Error('bad payload');
        const state: FilteredState = {
          posts: payload.data,
          page: pageNumber,
          totalPages: Math.max(1, Number(payload.meta?.total_pages) || 1),
        };
        categoryCache.current.set(key, state);
        return state;
      })
      .finally(() => {
        categoryRequests.current.delete(key);
      });
    categoryRequests.current.set(key, request);
    return request;
  }, [perPage]);

  const prefetchCategory = useCallback((categoryId: number) => {
    void fetchCategory(categoryId, 1).catch(() => {});
  }, [fetchCategory]);

  const loadCategory = useCallback(async (categoryId: number | 'all', pageNumber: number) => {
    const current = ++requestId.current;
    setError(false);
    setActive(categoryId);
    if (categoryId === 'all') {
      setLoading(false);
      setFiltered(null);
      return;
    }
    const cached = categoryCache.current.get(`${categoryId}:${pageNumber}`);
    if (cached) {
      setFiltered(cached);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const state = await fetchCategory(categoryId, pageNumber);
      if (current !== requestId.current) return;
      setFiltered(state);
    } catch {
      if (current !== requestId.current) return;
      setError(true);
      setFiltered({ posts: [], page: pageNumber, totalPages: 1 });
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [fetchCategory]);

  const currentPosts = active === 'all' ? posts : (filtered?.posts || []);
  const currentPage = active === 'all' ? page : (filtered?.page || 1);
  const currentTotalPages = active === 'all' ? totalPages : (filtered?.totalPages || 1);
  const groups = useMemo(() => groupPostsByMonth(currentPosts, timeZone), [currentPosts, timeZone]);

  const changeCategoryPage = (target: number) => {
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.closest('.mac-main')?.scrollTo({ top: 0 });
    void loadCategory(active, target);
  };

  const pagerLink = (target: number) => (target <= 1 ? '/' : `/?page=${target}`);
  const canPrev = currentPage > 1;
  const canNext = currentPage < currentTotalPages;

  return (
    <div className="mac-home" aria-busy={loading || undefined}>
      <div className="mac-heading">
        <h1 ref={headingRef} tabIndex={-1}>最近文章</h1>
        {visibleCategories.length > 0 && (
          <div className="mac-filters" role="group" aria-label="按分类筛选">
            <button
              type="button"
              aria-pressed={active === 'all'}
              onClick={() => loadCategory('all', 1)}
            >
              全部
            </button>
            {visibleCategories.map((category: any) => (
              <button
                key={category.id}
                type="button"
                title={category.name}
                aria-pressed={active === category.id}
                disabled={loading && active === category.id}
                onPointerEnter={() => prefetchCategory(category.id)}
                onFocus={() => prefetchCategory(category.id)}
                onClick={() => loadCategory(category.id, 1)}
              >
                {category.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading && (
        <p className="mac-empty" role="status">正在加载文章…</p>
      )}
      {error && !loading && (
        <p className="mac-empty" role="alert">
          文章加载失败，请稍后重试。
          {active !== 'all' && (
            <button type="button" className="mac-inline-link" onClick={() => loadCategory(active, currentPage)}>
              重试
            </button>
          )}
        </p>
      )}
      {!loading && !error && groups.length === 0 && (
        <p className="mac-empty">
          {active === 'all' ? '暂无已发布文章。' : '这个分类暂无已发布文章。'}
        </p>
      )}

      {!loading && !error && groups.map((group) => (
        <section className="mac-month" key={`${group.year}-${group.month}`}>
          <h2 className="mac-year-title">{group.label}</h2>
          <PostRows posts={group.posts} timeZone={timeZone} />
        </section>
      ))}

      {!loading && !error && currentTotalPages > 1 && (
        <nav className="mac-pager" aria-label="分页">
          {active === 'all' ? (
            canPrev ? (
              <Link href={pagerLink(currentPage - 1)} className="mac-pager-btn">
                <MacIcon name="chevron-left" size={14} /> 上一页
              </Link>
            ) : (
              <span className="mac-pager-btn is-disabled" aria-disabled="true">
                <MacIcon name="chevron-left" size={14} /> 上一页
              </span>
            )
          ) : (
            <button
              type="button"
              className="mac-pager-btn"
              disabled={!canPrev}
              onClick={() => changeCategoryPage(currentPage - 1)}
            >
              <MacIcon name="chevron-left" size={14} /> 上一页
            </button>
          )}
          <span className="mac-pager-status">{currentPage} / {currentTotalPages}</span>
          {active === 'all' ? (
            canNext ? (
              <Link href={pagerLink(currentPage + 1)} className="mac-pager-btn">
                下一页 <MacIcon name="chevron-right" size={14} />
              </Link>
            ) : (
              <span className="mac-pager-btn is-disabled" aria-disabled="true">
                下一页 <MacIcon name="chevron-right" size={14} />
              </span>
            )
          ) : (
            <button
              type="button"
              className="mac-pager-btn"
              disabled={!canNext}
              onClick={() => changeCategoryPage(currentPage + 1)}
            >
              下一页 <MacIcon name="chevron-right" size={14} />
            </button>
          )}
        </nav>
      )}
    </div>
  );
}
