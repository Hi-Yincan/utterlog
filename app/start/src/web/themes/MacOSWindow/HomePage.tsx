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
            <PostLink post={post} prefetch className="mac-post-row-link">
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

  useEffect(() => {
    requestId.current += 1;
    setActive('all');
    setFiltered(null);
    setLoading(false);
    setError(false);
  }, [page]);

  const visibleCategories = useMemo(
    () => categories.filter((category: any) => Number(category.count) > 0),
    [categories],
  );

  const loadCategory = useCallback(async (categoryId: number | 'all', pageNumber: number) => {
    const current = ++requestId.current;
    setError(false);
    if (categoryId === 'all') {
      setLoading(false);
      setFiltered(null);
      return;
    }
    setActive(categoryId);
    setLoading(true);
    try {
      const params = new URLSearchParams({
        type: 'post',
        status: 'publish',
        page: String(pageNumber),
        per_page: String(perPage || 10),
        category_id: String(categoryId),
      });
      const response = await fetch(`${API}/posts?${params}`, { credentials: 'omit' });
      if (!response.ok) throw new Error('request failed');
      const payload = await response.json();
      if (!payload?.success || !Array.isArray(payload.data)) throw new Error('bad payload');
      if (current !== requestId.current) return;
      setFiltered({
        posts: payload.data,
        page: pageNumber,
        totalPages: Math.max(1, Number(payload.meta?.total_pages) || 1),
      });
    } catch {
      if (current !== requestId.current) return;
      setError(true);
      setFiltered({ posts: [], page: pageNumber, totalPages: 1 });
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [perPage]);

  const currentPosts = active === 'all' ? posts : (filtered?.posts || []);
  const currentPage = active === 'all' ? page : (filtered?.page || 1);
  const currentTotalPages = active === 'all' ? totalPages : (filtered?.totalPages || 1);
  const groups = useMemo(() => groupPostsByMonth(currentPosts, timeZone), [currentPosts, timeZone]);

  const pagerLink = (target: number) => (target <= 1 ? '/' : `/?page=${target}`);
  const canPrev = currentPage > 1;
  const canNext = currentPage < currentTotalPages;

  return (
    <div className="mac-home">
      <div className="mac-heading">
        <h1>最近文章</h1>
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
                aria-pressed={active === category.id}
                disabled={loading && active === category.id}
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
              <Link href={pagerLink(currentPage - 1)} prefetch={false} className="mac-pager-btn">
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
              onClick={() => loadCategory(active, currentPage - 1)}
            >
              <MacIcon name="chevron-left" size={14} /> 上一页
            </button>
          )}
          <span className="mac-pager-status">{currentPage} / {currentTotalPages}</span>
          {active === 'all' ? (
            canNext ? (
              <Link href={pagerLink(currentPage + 1)} prefetch={false} className="mac-pager-btn">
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
              onClick={() => loadCategory(active, currentPage + 1)}
            >
              下一页 <MacIcon name="chevron-right" size={14} />
            </button>
          )}
        </nav>
      )}
    </div>
  );
}
