'use client';

import Link from '@/components/AppLink';

export default function TagsPage({ tags = [] }: { tags?: any[] }) {
  const sorted = [...tags].sort((a: any, b: any) => (b.count || 0) - (a.count || 0));

  return (
    <div className="mac-archive">
      <div className="mac-heading">
        <h1>标签</h1>
        <div className="mac-heading-meta">
          <span><strong>{sorted.length}</strong> 个标签</span>
        </div>
      </div>

      {sorted.length === 0 && <p className="mac-empty">还没有创建标签。</p>}

      <div className="mac-tag-cloud mac-tag-cloud--large">
        {sorted.map((tag: any) => (
          <Link key={tag.id} href={`/tags/${encodeURIComponent(tag.slug)}`} prefetch={false}>
            #{tag.name}
            <sup>{tag.count || 0}</sup>
          </Link>
        ))}
      </div>
    </div>
  );
}
