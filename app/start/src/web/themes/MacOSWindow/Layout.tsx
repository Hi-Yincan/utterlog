'use client';

import { useEffect, useRef, useState } from 'react';
import { useFocusTrap } from '@/components/ui/Modal';
import { usePathname } from '@/lib/navigation';
import Header from './Header';
import Sidebar from './Sidebar';
import Footer from './Footer';

export default function Layout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const windowRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const sync = () => {
      setCompact(media.matches);
      setDrawerOpen(false);
    };
    sync();
    setCollapsed(document.documentElement.dataset.macSidebar === 'collapsed');
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  // 抽屉显示时只让侧栏和工具栏进入 Tab 顺序，关闭后还原焦点。
  useFocusTrap({ active: drawerOpen, containerRef: windowRef });

  const toggleSidebar = () => {
    if (compact) {
      setDrawerOpen((open) => !open);
      return;
    }
    // 同一次站内导航沿用桌面选择，不影响手机抽屉。
    const root = document.documentElement;
    if (collapsed) delete root.dataset.macSidebar;
    else root.dataset.macSidebar = 'collapsed';
    setCollapsed(!collapsed);
  };

  return (
    <div className="mac-theme">
      <div ref={windowRef} className="mac-window" data-sidebar-open={drawerOpen ? '1' : undefined}>
        <Sidebar onNavigate={() => setDrawerOpen(false)} />
        <button
          type="button"
          className="mac-sidebar-scrim"
          aria-label="关闭侧边栏"
          tabIndex={-1}
          onClick={() => setDrawerOpen(false)}
        />
        <div className="mac-body">
          <Header
            sidebarOpen={compact ? drawerOpen : !collapsed}
            onToggleSidebar={toggleSidebar}
            onOpenSearch={() => setDrawerOpen(false)}
          />
          <main className="blog-main mac-main" id="main-content" data-scroll-restoration-id="mac-main" tabIndex={-1} inert={drawerOpen}>
            <div className="mac-content-inner">
              <div className="mac-page-body">{children}</div>
              <Footer />
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
