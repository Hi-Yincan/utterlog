'use client';

import Link from '@/components/AppLink';
import { MacIcon } from './macos-shared';

export default function NotFoundPage() {
  return (
    <div className="mac-notfound">
      <p className="mac-notfound-code">404</p>
      <h1>页面不存在</h1>
      <p>你访问的页面不存在，或者已经被移动到别处了。</p>
      <div className="mac-notfound-actions">
        <Link href="/" prefetch={false} className="mac-notfound-btn mac-notfound-btn--solid">
          <MacIcon name="home" size={15} /> 回到首页
        </Link>
        <Link href="/archives" prefetch={false} className="mac-notfound-btn">
          <MacIcon name="books" size={15} /> 翻翻归档
        </Link>
      </div>
    </div>
  );
}
