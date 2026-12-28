'use client';

import Link from '@/components/AppLink';
import { usePathname } from '@/lib/navigation';
import { useThemeContext, type MenuItem } from '@/lib/theme-context';
import { MacIcon, iconForHref } from './macos-shared';

interface SidebarLink {
  href: string;
  label: string;
  external?: boolean;
  children?: SidebarLink[];
}

interface SidebarSection {
  title: string;
  links: SidebarLink[];
}

const FALLBACK_SECTIONS: SidebarSection[] = [
  {
    title: '我的书桌',
    links: [
      { href: '/', label: '首页' },
      { href: '/archives', label: '归档' },
      { href: '/moments', label: '说说' },
      { href: '/guestbook', label: '留言' },
    ],
  },
  {
    title: '一些小天地',
    links: [
      { href: '/links', label: '友链' },
      { href: '/feeds', label: '订阅' },
      { href: '/about', label: '关于' },
    ],
  },
  {
    title: '归档与发现',
    links: [
      { href: '/categories', label: '分类' },
      { href: '/tags', label: '标签' },
    ],
  },
];

function toLink(item: MenuItem): SidebarLink {
  const href = item.href || '#';
  return {
    href,
    label: item.label || href,
    external: /^https?:\/\//i.test(href),
    children: item.children?.length ? item.children.map(toLink) : undefined,
  };
}

function buildSections(menu: MenuItem[] | undefined): SidebarSection[] {
  if (!menu?.length) return FALLBACK_SECTIONS;
  const sections: SidebarSection[] = [];
  const flat: SidebarLink[] = [];
  for (const raw of menu) {
    const item = toLink(raw);
    if (item.children?.length) {
      sections.push({ title: item.label, links: item.children });
    } else {
      flat.push(item);
    }
  }
  if (flat.length) sections.unshift({ title: sections.length ? '导航' : '我的书桌', links: flat });
  return sections;
}

export default function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { site, owner, menus, pages } = useThemeContext();
  const visibleFallback = FALLBACK_SECTIONS
    .map((section) => ({
      ...section,
      links: section.links.filter((link) => {
        if (!link.href.startsWith('/') || link.href.startsWith('//')) return true;
        const path = `/${link.href.replace(/^\/+/, '').split(/[?#]/, 1)[0].replace(/\/+$/, '')}`;
        return (pages as Record<string, boolean>)[path] !== false;
      }),
    }))
    .filter((section) => section.links.length > 0);
  const sections = menus.header?.length ? buildSections(menus.header) : visibleFallback;

  const siteName = site.title || 'Utterlog';
  const avatar = owner.avatar || site.logo || '';
  const host = site.url ? site.url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '') : '';
  const small = site.subtitle || host || owner.nickname || 'Utterlog';

  const isActive = (href: string) => {
    if (!href || href === '#') return false;
    if (/^https?:\/\//i.test(href)) return false;
    const path = href.split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/';
    if (path === '/') return pathname === '/' || /^\/page\/\d+\/?$/.test(pathname);
    if (path === '/archives' && pathname.startsWith('/date/')) return true;
    return pathname === path || pathname.startsWith(`${path}/`);
  };

  const renderLink = (link: SidebarLink, key: string) => {
    const active = isActive(link.href);
    const icon = iconForHref(link.href, link.label);
    return (
      <Link
        key={key}
        href={link.href}
        onClick={onNavigate}
        className={`mac-nav-link${active ? ' active' : ''}`}
        aria-current={active ? 'page' : undefined}
        {...(link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        <MacIcon name={icon} />
        <span title={link.label}>{link.label}</span>
        {link.external && <MacIcon name="external" size={13} className="mac-nav-external" />}
      </Link>
    );
  };

  return (
    <aside id="site-nav" className="mac-sidebar">
      <div className="mac-lights" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>

      <Link href="/" className="mac-profile" onClick={onNavigate}>
        <span className="mac-profile-avatar" aria-hidden="true">
          {Array.from(siteName)[0] || 'U'}
          {avatar && (
            <img
              src={avatar}
              alt=""
              width={40}
              height={40}
              loading="eager"
              decoding="async"
              ref={(img) => {
                if (img?.complete && !img.naturalWidth) img.hidden = true;
              }}
              onError={(event) => { event.currentTarget.hidden = true; }}
            />
          )}
        </span>
        <span className="mac-profile-copy">
          <strong>{siteName}</strong>
          <small>{small}</small>
        </span>
      </Link>

      <nav className="mac-nav" aria-label="站点栏目">
        {sections.map((section) => (
          <section key={section.title} className="mac-nav-section">
            <h2>{section.title}</h2>
            {section.links.map((link, index) =>
              link.children?.length ? (
                <div key={`${link.href}-${index}`} className="mac-nav-group">
                  <span className="mac-nav-group-title">{link.label}</span>
                  {link.children.map((child, childIndex) => renderLink(child, `${child.href}-${childIndex}`))}
                </div>
              ) : renderLink(link, `${link.href}-${index}`),
            )}
          </section>
        ))}
      </nav>
    </aside>
  );
}
