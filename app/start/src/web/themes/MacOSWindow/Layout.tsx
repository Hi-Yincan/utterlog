'use client';

import { useEffect, useState } from 'react';
import { usePathname } from '@/lib/navigation';
import Header from './Header';
import Sidebar from './Sidebar';
import Footer from './Footer';

export default function Layout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen]);

  return (
    <div className="mac-theme">
      <div className="mac-window" data-sidebar-open={sidebarOpen ? '1' : undefined}>
        <Sidebar onNavigate={() => setSidebarOpen(false)} />
        <button
          type="button"
          className="mac-sidebar-scrim"
          aria-label="关闭侧边栏"
          tabIndex={sidebarOpen ? 0 : -1}
          onClick={() => setSidebarOpen(false)}
        />
        <div className="mac-body">
          <Header sidebarOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen((open) => !open)} />
          <main className="blog-main mac-main" id="main-content" tabIndex={-1}>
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
