'use client';

import { useMemo, useState } from 'react';
import Link from '@/components/AppLink';
import { PostRows } from './HomePage';
import { groupPostsByMonth } from './macos-shared';

export default function TagPage({
  tag,
  posts = [],
  timeZone = 'UTC',
}: {
  tag: any;
  posts?: any[];
  timeZone?: string;
}) {
  const name = tag?.name || '标签';
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return posts;
    return posts.filter((post: any) => `${post?.title || ''} ${post?.excerpt || ''}`.toLowerCase().includes(q));
  }, [posts, query]);
  const groups = groupPostsByMonth(filtered, timeZone);

  return (
    <div className="mac-archive">
      <div className="mac-heading">
        <h1>#{name}</h1>
        <div className="mac-heading-meta">
          <span><strong>{filtered.length}</strong> 篇文章</span>
        </div>
      </div>

      <div className="mac-tag-search">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="在当前标签中搜索…"
          aria-label={`在标签 ${name} 中搜索文章`}
        />
      </div>

      {filtered.length === 0 && (
        <p className="mac-empty">
          {query.trim()
            ? '没有找到匹配的文章，换个关键词试试。'
            : <>这个标签还没有文章，去 <Link href="/archives" prefetch={false}>归档</Link> 看看别的吧。</>}
        </p>
      )}

      {groups.map((group) => (
        <section className="mac-month" key={`${group.year}-${group.month}`}>
          <h2 className="mac-year-title">{group.label}</h2>
          <PostRows posts={group.posts} timeZone={timeZone} />
        </section>
      ))}
    </div>
  );
}
