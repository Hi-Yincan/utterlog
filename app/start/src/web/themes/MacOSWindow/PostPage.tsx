'use client';

import { useState } from 'react';
import Link from '@/components/AppLink';
import CommentList from '@/components/blog/CommentList';
import PostContent from '@/components/blog/PostContent';
import PostNavigation from '@/components/blog/PostNavigation';
import VideoPostBody from '@/components/blog/VideoPostBody';
import { useThemeContext } from '@/lib/theme-context';
import {
  formatDateInTimeZone,
  formatDateTimeInTimeZone,
  resolveSiteTimeZone,
} from '@/lib/timezone';
import { postDateInput } from '@/lib/post-date';
import { MacIcon, plainText } from './macos-shared';

export default function PostPage({ post, options }: { post: any; options?: Record<string, string> }) {
  const ctx = useThemeContext();
  const mergedOptions = options || ctx.options || {};
  const timeZone = ctx.timeZone || resolveSiteTimeZone(mergedOptions);

  const [comments, setComments] = useState<{ postId: number; count: number }>();
  const commentCount = comments && comments.postId === post.id ? comments.count : Number(post.comment_count || 0);
  const isVideo = post?.type === 'video';
  const displayDate = postDateInput(post);
  const published = formatDateInTimeZone(displayDate, 'zh-CN', {
    year: 'numeric', month: 'long', day: 'numeric',
  }, timeZone);
  const updatedRaw = post?.updated_at;
  const updated = updatedRaw
    ? formatDateTimeInTimeZone(updatedRaw, 'zh-CN', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false,
      }, timeZone)
    : '';
  const wordCount = Number(post?.word_count || 0);
  const readMinutes = wordCount > 0 ? Math.max(1, Math.ceil(wordCount / 400)) : 0;
  const summary = plainText(post?.ai_summary || post?.excerpt).slice(0, 320);
  const categories = Array.isArray(post?.categories) ? post.categories : [];
  const tags = Array.isArray(post?.tags) ? post.tags : [];

  return (
    <article className="mac-post-detail" id="post-detail">
      <div className="mac-post-header">
        <Link href="/" className="mac-back-link">
          <MacIcon name="chevron-left" size={16} /> 返回文章列表
        </Link>

        <h1 className="mac-post-title">{post?.title || '无标题'}</h1>

        <div className="mac-post-time">
          <time dateTime={String(displayDate)}>{published}</time>
          {updated && <span> · 更新于 {updated}</span>}
        </div>

        <div className="mac-post-meta-row">
          <div className="mac-post-tags">
            {categories.map((category: any) => (
              <Link
                key={`cat-${category.id}`}
                href={`/categories/${encodeURIComponent(category.slug)}`}
                className="mac-post-tag"
              >
                {category.name}
              </Link>
            ))}
            {tags.map((tag: any) => (
              <Link
                key={`tag-${tag.id || tag.slug}`}
                href={`/tags/${encodeURIComponent(tag.slug)}`}
                className="mac-post-tag mac-post-tag--hash"
              >
                #{tag.name}
              </Link>
            ))}
          </div>

          <div className="mac-post-stats">
            <span title="阅读数"><MacIcon name="eye" size={14} /> {Number(post?.view_count || 0).toLocaleString()}</span>
            <a href="#comments-section" className="mac-post-stat-link" aria-label={`跳到评论（${commentCount} 条）`}>
              <MacIcon name="comment" size={14} /> {commentCount.toLocaleString()}
            </a>
            {wordCount > 0 && (
              <span title="字数"><MacIcon name="essay" size={14} /> {wordCount.toLocaleString()} 字</span>
            )}
            {readMinutes > 0 && (
              <span title="预计阅读时间"><MacIcon name="clock" size={14} /> {readMinutes} 分钟</span>
            )}
          </div>
        </div>
      </div>

      {summary && <p className="mac-post-summary">{summary}</p>}

      <div className="mac-prose">
        {isVideo ? (
          <>
            <VideoPostBody post={post} />
            {post?.content ? <PostContent content={post.content} /> : null}
          </>
        ) : (
          <PostContent content={post?.content || ''} />
        )}
      </div>

      <section className="mac-post-nav" aria-label="继续阅读">
        <PostNavigation key={post?.id} postId={post?.id} coverUrl={post?.cover_url} />
      </section>

      <section className="mac-comments" id="comments-section" aria-label="评论">
        <CommentList
          key={post.id}
          postId={post.id}
          onCommentCountChange={(count) => setComments({ postId: post.id, count })}
          collapsibleForm
        />
      </section>
    </article>
  );
}
