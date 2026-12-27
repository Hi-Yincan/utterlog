'use client';

import Link from '@/components/AppLink';
import { PostRows } from './HomePage';
import { MacIcon, groupPostsByYearMonth } from './macos-shared';

export default function CategoryPage({
  category,
  posts = [],
  timeZone = 'UTC',
}: {
  category: any;
  posts?: any[];
  timeZone?: string;
}) {
  const name = category?.name || '分类';
  const description = category?.description || `关于${name}的记录与分享。`;
  const years = groupPostsByYearMonth(posts, timeZone);

  return (
    <div className="mac-archive">
      <div className="mac-heading">
        <h1>{name}</h1>
        <div className="mac-heading-meta">
          <span><strong>{posts.length}</strong> 篇文章</span>
        </div>
      </div>
      <p className="mac-taxonomy-desc">{description}</p>

      {posts.length === 0 && (
        <p className="mac-empty">
          这个分类还没有文章，去 <Link href="/archives" prefetch={false}>归档</Link> 看看别的吧。
        </p>
      )}

      {years.map((year) => (
        <section className="mac-archive-year" key={year.year}>
          <div className="mac-year-heading">
            <span className="mac-year-title">{year.year}年</span>
            <span>{year.months.reduce((sum, month) => sum + month.posts.length, 0)} 篇</span>
          </div>
          {year.months.map((month) => (
            <div className="mac-month" key={`${year.year}-${month.month}`}>
              <h2 className="mac-year-title">{month.label}</h2>
              <PostRows posts={month.posts} timeZone={timeZone} />
            </div>
          ))}
        </section>
      ))}

      <div className="mac-archive-back">
        <Link href="/categories" prefetch={false} className="mac-pager-btn">
          <MacIcon name="chevron-left" size={14} /> 全部分类
        </Link>
      </div>
    </div>
  );
}
