'use client';

import Link from '@/components/AppLink';
import { MacIcon } from './macos-shared';

export default function CategoriesPage({ categories = [] }: { categories?: any[] }) {
  const visible = categories.filter((category: any) => Number(category.count) > 0);
  const total = categories.reduce((sum: number, item: any) => sum + (Number(item.count) || 0), 0);

  return (
    <div className="mac-archive">
      <div className="mac-heading">
        <h1>分类</h1>
        <div className="mac-heading-meta">
          <span><strong>{categories.length}</strong> 个分类</span>
          <span><strong>{total.toLocaleString()}</strong> 篇文章</span>
        </div>
      </div>

      {categories.length === 0 && <p className="mac-empty">还没有创建分类。</p>}

      <div className="mac-cat-grid">
        {(visible.length ? visible : categories).map((category: any) => (
          <Link
            key={category.id}
            href={`/categories/${encodeURIComponent(category.slug)}`}
            prefetch={false}
            className="mac-cat-card"
          >
            <span className="mac-cat-icon" aria-hidden="true">
              <MacIcon name="folder" size={19} />
            </span>
            <span className="mac-cat-copy">
              <strong>{category.name}</strong>
              <small>{category.description || `关于${category.name}的记录与分享`}</small>
            </span>
            <span className="mac-cat-count">{category.count || 0} 篇</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
