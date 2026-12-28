'use client';

import { useState } from 'react';
import CommentList from '@/components/blog/CommentList';
import { MacIcon } from './macos-shared';

export default function GuestbookPage({
  postId,
  commentCount,
}: {
  postId: number;
  commentCount: number;
  commentAuthors?: number;
  lastCommentAt?: number;
}) {
  const [count, setCount] = useState(commentCount);

  return (
    <div className="mac-guestbook" id="guestbook">
      <div className="mac-heading">
        <h1>留言</h1>
        <div className="mac-heading-meta">
          <span><i className="fa-regular fa-comment" aria-hidden="true" /> <strong>{Number(count).toLocaleString()}</strong> 条留言</span>
        </div>
      </div>

      <div className="mac-guestbook-intro">
        <span className="mac-guestbook-intro-icon" aria-hidden="true">
          <MacIcon name="message" size={19} />
        </span>
        <div>
          <h2>路过时，留下一句话。</h2>
          <p>关于这里的文章、路上的风景，或是今天的心情，都欢迎写下来。每一句留言都能在这里继续对话。</p>
        </div>
      </div>

      <section className="mac-comments" aria-label="留言与回复">
        <CommentList
          postId={postId}
          noun="留言"
          onCommentCountChange={setCount}
          formPlacement="top"
          collapsibleForm
        />
      </section>
    </div>
  );
}
