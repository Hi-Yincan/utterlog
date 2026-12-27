'use client';

import Link from '@/components/AppLink';
import PostLink from '@/components/blog/PostLink';
import { formatMonthDayInTimeZone } from '@/lib/timezone';
import { MacIcon, plainText } from './macos-shared';

export default function DashboardPage({
  posts = [],
  hotPosts = [],
  comments = [],
  categories = [],
  tags = [],
  stats = {},
  timeZone = 'UTC',
  siteTitle = 'Utterlog',
}: {
  posts?: any[];
  hotPosts?: any[];
  moments?: any[];
  momentTotal?: number;
  comments?: any[];
  momentComments?: any[];
  commentRanking?: any[];
  featuredComments?: any[];
  links?: any[];
  categories?: any[];
  tags?: any[];
  stats?: any;
  timeZone?: string;
  siteTitle?: string;
}) {
  const summary = [
    { label: '文章', value: stats?.post_count ?? posts.length, icon: 'article' },
    { label: '评论', value: stats?.comment_count ?? 0, icon: 'comment' },
    { label: '字数', value: stats?.word_count ?? 0, icon: 'essay' },
    { label: '浏览', value: stats?.total_views ?? 0, icon: 'eye' },
  ];
  const recentComments = comments.slice(0, 6);
  const sortedTags = [...tags].sort((a: any, b: any) => (b.count || 0) - (a.count || 0)).slice(0, 18);

  return (
    <div className="mac-dashboard">
      <div className="mac-heading">
        <h1>{siteTitle} · 站点概览</h1>
        <div className="mac-heading-meta">
          <span>运行 <strong>{Number(stats?.days || 0).toLocaleString()}</strong> 天</span>
        </div>
      </div>

      <div className="mac-stat-grid">
        {summary.map((item) => (
          <div className="mac-stat-card" key={item.label}>
            <MacIcon name={item.icon} size={18} />
            <strong>{Number(item.value || 0).toLocaleString()}</strong>
            <span>{item.label}</span>
          </div>
        ))}
      </div>

      <div className="mac-dash-grid">
        <section className="mac-panel">
          <header className="mac-block-head">
            <h2><MacIcon name="article" size={16} /> 最新文章</h2>
            <Link href="/archives" prefetch={false} className="mac-panel-more">全部</Link>
          </header>
          <ul className="mac-mini-list">
            {posts.slice(0, 8).map((post: any) => (
              <li key={post.id}>
                <PostLink post={post} prefetch>{post.title}</PostLink>
                <time>{formatMonthDayInTimeZone(post.published_at || post.created_at, timeZone)}</time>
              </li>
            ))}
            {posts.length === 0 && <li className="mac-mini-empty">暂无文章</li>}
          </ul>
        </section>

        <section className="mac-panel">
          <header className="mac-block-head">
            <h2><MacIcon name="comment" size={16} /> 最近评论</h2>
          </header>
          <ul className="mac-mini-list mac-mini-list--comments">
            {recentComments.map((comment: any, index: number) => (
              <li key={comment.id || index}>
                <strong>{comment.author || comment.author_name || '访客'}</strong>
                <p>{plainText(comment.content).slice(0, 70)}</p>
                <time>{formatMonthDayInTimeZone(comment.created_at, timeZone)}</time>
              </li>
            ))}
            {recentComments.length === 0 && <li className="mac-mini-empty">暂无评论</li>}
          </ul>
        </section>

        <section className="mac-panel">
          <header className="mac-block-head">
            <h2><MacIcon name="fire" size={16} /> 热门文章</h2>
          </header>
          <ul className="mac-mini-list">
            {hotPosts.slice(0, 8).map((post: any) => (
              <li key={post.id}>
                <PostLink post={post} prefetch>{post.title}</PostLink>
                <time>{Number(post.view_count || 0).toLocaleString()} 阅读</time>
              </li>
            ))}
            {hotPosts.length === 0 && <li className="mac-mini-empty">暂无数据</li>}
          </ul>
        </section>

        <section className="mac-panel">
          <header className="mac-block-head">
            <h2><MacIcon name="folder" size={16} /> 分类与标签</h2>
          </header>
          <div className="mac-dash-cats">
            {categories.filter((category: any) => Number(category.count) > 0).map((category: any) => (
              <Link key={category.id} href={`/categories/${encodeURIComponent(category.slug)}`} prefetch={false}>
                {category.name} <sup>{category.count}</sup>
              </Link>
            ))}
          </div>
          <div className="mac-tag-cloud">
            {sortedTags.map((tag: any) => (
              <Link key={tag.id} href={`/tags/${encodeURIComponent(tag.slug)}`} prefetch={false}>
                #{tag.name}<sup>{tag.count || 0}</sup>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
