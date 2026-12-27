'use client';

import Link from '@/components/AppLink';
import { PostRows } from './HomePage';
import { MacIcon, groupPostsByYearMonth } from './macos-shared';

export default function ArchivePage({
  posts = [],
  categories = [],
  tags = [],
  stats = {},
  timeZone = 'UTC',
}: {
  posts?: any[];
  categories?: any[];
  tags?: any[];
  stats?: any;
  timeZone?: string;
}) {
  const years = groupPostsByYearMonth(posts, timeZone);
  const sortedTags = [...tags].sort((a: any, b: any) => (b.count || 0) - (a.count || 0));
  const total = stats?.post_count || posts.length;

  return (
    <div className="mac-archive">
      <div className="mac-heading">
        <h1>归档</h1>
        <div className="mac-heading-meta">
          <span><strong>{Number(total).toLocaleString()}</strong> 篇文章</span>
          <span><strong>{categories.length}</strong> 个分类</span>
          <span><strong>{tags.length}</strong> 个标签</span>
          {stats?.word_count ? <span><strong>{Number(stats.word_count).toLocaleString()}</strong> 字</span> : null}
        </div>
      </div>

      {years.length === 0 && <p className="mac-empty">这里还没有文章。</p>}

      {years.map((year) => (
        <section className="mac-archive-year" key={year.year}>
          <div className="mac-year-heading">
            <Link href={`/date/${year.year}`} prefetch={false} className="mac-year-title">
              {year.year}年
            </Link>
            <span>{year.months.reduce((sum, month) => sum + month.posts.length, 0)} 篇</span>
          </div>
          {year.months.map((month) => (
            <div className="mac-month" key={`${year.year}-${month.month}`}>
              <h2 className="mac-year-title">
                <Link href={`/date/${year.year}/${String(month.month).padStart(2, '0')}`} prefetch={false}>
                  {month.label}
                </Link>
                <span>{month.posts.length} 篇</span>
              </h2>
              <PostRows posts={month.posts} timeZone={timeZone} />
            </div>
          ))}
        </section>
      ))}

      {sortedTags.length > 0 && (
        <section className="mac-archive-block">
          <div className="mac-block-head">
            <h2><MacIcon name="tag" size={16} /> 标签</h2>
            <span>{sortedTags.length} 个</span>
          </div>
          <div className="mac-tag-cloud">
            {sortedTags.map((tag: any) => (
              <Link key={tag.id} href={`/tags/${encodeURIComponent(tag.slug)}`} prefetch={false}>
                #{tag.name}
                <sup>{tag.count || 0}</sup>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
