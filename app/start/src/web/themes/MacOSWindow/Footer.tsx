'use client';

import Link from '@/components/AppLink';
import { useThemeContext } from '@/lib/theme-context';

export default function Footer() {
  const { site, menus, pages } = useThemeContext();
  const footerItems = menus.footer || [];
  const year = new Date().getFullYear();
  const siteName = site.title || 'Utterlog';

  const fallbackItems = [
    { href: '/feed', label: 'RSS' },
    { href: '/archives', label: '归档' },
    { href: '/about', label: '关于' },
  ].filter((item) => (pages as Record<string, boolean>)[item.href] !== false);
  const items = footerItems.length ? footerItems : fallbackItems;

  return (
    <footer className="mac-footer">
      <div className="mac-footer-copy">
        © {year} <Link href="/" prefetch={false}>{siteName}</Link>
      </div>
      <div className="mac-footer-side">
        <nav className="mac-footer-links" aria-label="页脚导航">
          {items.map((item, index) => (
            <Link
              key={`${item.href}-${item.label}-${index}`}
              href={item.href || '#'}
              prefetch={false}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <span className="mac-footer-theme">MacOS窗口 · Utterlog</span>
      </div>
    </footer>
  );
}
