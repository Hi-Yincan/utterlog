'use client';

import './code-highlight-styles.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { articlePlugins, articleRemarks } from '../../../../../shared/article-markdown';
// 语法高亮走 @/lib/prism：那里只注册了本站真正会用到的十几种语言，
// 而不是 rehype-prism-plus/common 的 38 种 —— 差别是文章页那个 chunk
// 314KB → 约 30KB（详见 lib/prism.ts 的注释）。
// 下面是已传 ignoreMissing: true，集合外的语言只是不高亮，不会抛错。
import { rehypePrism } from '@/lib/prism';
import { useScrollReveal } from '@/lib/use-scroll-reveal';
import 'prismjs/themes/prism-tomorrow.css';
import { siteFaviconUrl } from '@/lib/site-favicon';

import LazyImage from './LazyImage';
import { scheduleLiteZoomSync } from '@/lib/litezoom';
import ImageGrid from './ImageGrid';
import MomentEmbed from './MomentEmbed';
import GitHubRepoCard from './GitHubRepoCard';
import XPostEmbed from './XPostEmbed';
import { prepareArticle } from '../../../../../shared/article-text';

interface PostContentProps {
  content: string;
}

// Both public and private surfaces sanitize before any component can render a shortcode.
const REHYPE_PLUGINS = [...articlePlugins, [rehypePrism, { showLineNumbers:true,ignoreMissing:true }] as any];

// Code block with copy button + collapse for >20 lines
function CodeBlock({ children, className, ...props }: React.HTMLAttributes<HTMLPreElement>) {
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(true);
  const [lineCount, setLineCount] = useState(0);
  const codeRef = useRef<HTMLPreElement>(null);

  // Count lines from rendered DOM
  useEffect(() => {
    if (!codeRef.current) return;
    const lines = codeRef.current.querySelectorAll('.code-line');
    setLineCount(lines.length > 0 ? lines.length : (codeRef.current.textContent?.split('\n').length || 1));
  }, [children]);

  const showLineNumbers = lineCount > 1;
  const isLong = lineCount > 20;

  const handleCopy = async () => {
    // Extract only actual code text, skipping line numbers
    const pre = codeRef.current;
    if (!pre) return;
    const codeElement = pre.querySelector('code');
    let text = '';
    if (codeElement) {
      // Get text from each .code-line span, ignoring ::before pseudo-elements
      const lines = codeElement.querySelectorAll('.code-line');
      if (lines.length > 0) {
        text = Array.from(lines).map(line => {
          // Clone, remove any line-number elements if they exist as real nodes
          const clone = line.cloneNode(true) as HTMLElement;
          clone.querySelectorAll('.line-number-style').forEach(n => n.remove());
          return clone.textContent || '';
        }).join('\n');
      } else {
        text = codeElement.textContent || '';
      }
    } else {
      text = pre.textContent || '';
    }
    try {
      await navigator.clipboard.writeText(text.trim());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  return (
    <div className={`code-block-wrapper${isLong && collapsed ? ' collapsed' : ''}${showLineNumbers ? ' with-line-numbers' : ''}`}>
      {/* Copy button */}
      <button className="code-copy-btn" onClick={handleCopy} title="复制代码">
        {copied ? (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
        )}
      </button>
      <pre ref={codeRef} className={className} {...props}>
        {children}
      </pre>
      {/* Expand/collapse for long code */}
      {isLong && (
        <button className="code-expand-btn" onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? `展开全部 (${lineCount} 行)` : '收起'}
        </button>
      )}
    </div>
  );
}

// External link with icon + mshots preview bubble tooltip
function ExternalLink({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  const [hover, setHover] = useState(false);
  const siteHost = typeof window === 'undefined' ? '' : window.location.host;
  const isExternal = href && (href.startsWith('http://') || href.startsWith('https://')) && (!siteHost || !href.includes(siteHost));

  if (!isExternal) {
    return <a href={href} {...props}>{children}</a>;
  }

  // Skip preview for file downloads (zip, pdf, exe, etc.)
  const fileExts = /\.(zip|rar|7z|tar|gz|pdf|exe|dmg|apk|deb|rpm|msi|iso|mp3|mp4|avi|mov|mkv)(\?|$)/i;
  const showPreview = !fileExts.test(href!);
  const mshotsUrl = `https://s0.wp.com/mshots/v1/${encodeURIComponent(href!)}?w=400&h=300`;

  return (
    <a
      // 外链一律经过 /go 确认页：同页跳转，确认后再前往目标站。
      href={`/go?url=${encodeURIComponent(href!)}`}
      rel="noopener noreferrer"
      className="blog-external-link"
      style={{ position: 'relative' }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onMouseDown={(e) => { if (e.button !== 0) e.preventDefault(); }}
      {...props}
    >
      <img
        src={siteFaviconUrl(href || '')}
        alt=""
        width={16}
        height={16}
        style={{ width: '16px', height: '16px', minWidth: '16px', minHeight: '16px', verticalAlign: 'middle', display: 'inline-block', marginRight: '4px', marginTop: '-2px' }}
        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
      />
      {children}
      <i className="fa-regular fa-arrow-up-right-from-square" style={{ fontSize: '10px', marginLeft: '3px', opacity: 0.5, verticalAlign: 'middle' }} />
      {hover && showPreview && (
        <span style={{
          position: 'absolute', left: '50%', bottom: '100%', transform: 'translateX(-50%)',
          marginBottom: '6px', zIndex: 99999, width: '300px', borderRadius: '1px',
          background: 'rgba(255,255,255,0.92)',
          backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
          border: '1px solid rgba(0,0,0,0.06)',
          boxShadow: '0 12px 40px rgba(0,0,0,0.12), 0 2px 8px rgba(0,0,0,0.06)',
          overflow: 'hidden', pointerEvents: 'none',
        }}>
          <span style={{ display: 'block', width: '100%', height: '170px', background: '#f5f5f5' }}>
            <img src={mshotsUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '5px', padding: '8px 12px', fontSize: '11px', color: '#888', borderTop: '1px solid rgba(0,0,0,0.04)' }}>
            <i className="fa-regular fa-globe" style={{ fontSize: '12px', flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {(() => { try { const u = new URL(href!); return u.origin + '/'; } catch { return href; } })()}
            </span>
          </span>
        </span>
      )}
    </a>
  );
}

export default function PostContent({ content }: PostContentProps) {
  const [exifMap, setExifMap] = useState<Record<string, Record<string, string>>>({});
  // Mirror exifMap into a ref so the memoized components factory can
  // read the latest value without taking exifMap as a dep (which
  // would change the factory identity when the exif fetch resolves
  // and force-remount every LazyImage — causing the initial fade-in
  // to replay ~500ms after content load).
  const exifMapRef = useRef(exifMap);
  exifMapRef.current = exifMap;

  // Attach click handler to all images inside blog-prose. Collect
  // every `.blog-image img` into the gallery list on each click so
  // the overlay can step through all the post's images in order.
  const containerRef = useRef<HTMLDivElement>(null);
  // 正文只给图片和代码块做滚动显现 —— 段落逐个淡入会把长文读得很碎。
  // 不错开（stagger=0）：读到哪儿就该看到哪儿，不该等。
  // 'soft' 让它们用更小的位移（12px），这两类元素本来就占地方，动大了晃眼。
  const revealRef = useScrollReveal<HTMLDivElement>(
    ':scope > p > img, :scope > img, :scope > pre, :scope > figure, :scope > table',
    0,
    'soft',
  );
  // blog-prose 这个节点上已经挂了 containerRef（图片点击、代码复制都用它），
  // 两个 ref 指向同一个元素，用 callback ref 一起赋值
  const setProseRef = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
    revealRef.current = el;
  }, [revealRef]);

  // 正文图片灯箱交给 LiteZoom（缩放 / 平移 / 缩略图条），接入细节见
  // web/lib/litezoom.ts。依赖 content：客户端切文章时正文是新节点，
  // LiteZoom 没有事件委托也没有 MutationObserver，必须重新 refresh。
  //
  // 换掉的是原来这里的一段捕获阶段点击委托 + React 版 <Lightbox>。两处
  // 行为差异，都是有意接受的：
  //   1. 失去了「从被点缩略图原位放大到全屏」的 FLIP 动画，改用 LiteZoom
  //      自带的打开动画。
  //   2. 图片被 markdown 链接包住时（`[![alt](src)](href)`），原来是拦掉
  //      导航强制开灯箱；LiteZoom 的规则是 —— href 指向图片就拿它当高清
  //      原图（这是升级），href 是普通链接就放行跳转、不开灯箱。
  // Moments 页仍然用 React 版 Lightbox，不受影响。
  useEffect(() => scheduleLiteZoomSync(), [content]);

  // Fetch EXIF data for all images in the post
  useEffect(() => {
    const timer = setTimeout(() => {
      const el = containerRef.current;
      if (!el) return;
      const imgs = el.querySelectorAll('.blog-image img');
      const urls = Array.from(imgs).flatMap(img => {
        const el = img as HTMLImageElement;
        const raw = el.getAttribute('src') || '';
        const absolute = el.currentSrc || el.src || '';
        return raw && absolute && raw !== absolute ? [raw, absolute] : [raw || absolute];
      }).filter(Boolean);
      if (urls.length === 0) return;
      const apiBase = '/api/v1';
      fetch(`${apiBase}/media/exif?urls=${urls.map(encodeURIComponent).join(',')}`)
        .then(r => r.json())
        .then(r => { if (r.data) setExifMap(r.data); })
        .catch(() => {});
    }, 500);
    return () => clearTimeout(timer);
  }, [content]);

  // Stabilize the `components` map — react-markdown 10 uses each
  // entry as a React component type, so a fresh inline arrow function
  // on every render looks like a brand-new component to the reconciler
  // and every <p>/<img>/<a>/<pre> gets torn down and recreated. That's
  // what was making article images re-fade when the lightbox opened
  // or closed: the LazyImage subtree remounted, `loaded` reset to
  // false, and the blur-release animation replayed. The factory reads
  // `exifMapRef.current` so fresh exif data still propagates without
  // invalidating the factory identity.
  const components = useMemo(() => ({
    p: ({ node, children, ...props }: any) => <p {...props}>{children}</p>,
    img: ({ node, ...props }: any) => (
      <LazyImage {...props} exifData={typeof props.src === 'string' ? exifMapRef.current[props.src] : undefined} />
    ),
    pre: ({ node, ...props }: any) => <CodeBlock {...props} />,
    a: ({ node, ...props }: any) => {
      // .md-download-btn 是 [download] shortcode 渲染的按钮，不该被
      // ExternalLink 包成"网站 favicon + 外链 icon"的预览链接 ——
      // 它是按钮不是链接，favicon 看上去像 logo，右侧外链 icon 也
      // 是无意义装饰。透传成原生 <a>，保持按钮纯净。
      const className = (props.className || '') as string;
      if (className.split(/\s+/).includes('md-download-btn')) {
        return <a {...props} />;
      }
      return <ExternalLink {...props} />;
    },
    div: ({ node, ...props }: any) => {
      const el = props as any;
      // Image grid
      if (el['data-image-grid'] !== undefined) {
        const images: { src: string; alt: string }[] = [];
        if (node?.children) {
          for (const child of node.children) {
            if (child.type === 'element' && child.tagName === 'img') {
              const p = child.properties as any;
              if (p?.['dataGridSrc']) {
                images.push({ src: String(p['dataGridSrc']), alt: String(p['dataGridAlt'] || '') });
              }
            }
          }
        }
        if (images.length > 0) {
          const cols = el['data-cols'] ? parseInt(el['data-cols']) : undefined;
          return <ImageGrid images={images} cols={cols} exifMap={exifMapRef.current} />;
        }
      }
      // Music player shortcode
      if (el['data-music-player'] !== undefined) {
        const MusicPlayer = require('@/components/blog/MusicPlayer').default;
        return <MusicPlayer
          title={el['data-title'] || ''}
          artist={el['data-artist'] || ''}
          cover={el['data-cover'] || ''}
          url={el['data-url'] || ''}
          platform={el['data-platform'] || 'netease'}
          id={el['data-id'] || ''}
        />;
      }
      // Moment shortcode
      if (el['data-moment-embed'] !== undefined) {
        return <MomentEmbed id={el['data-id'] || ''} />;
      }
      // GitHub repo card
      if (el['data-github-repo-card'] !== undefined) {
        return <GitHubRepoCard owner={el['data-owner'] || ''} repo={el['data-repo'] || ''} url={el['data-url'] || ''} />;
      }
      // X/Twitter post embed
      if (el['data-x-post-embed'] !== undefined) {
        return <XPostEmbed url={el['data-url'] || ''} />;
      }
      return <div {...props} />;
    },
  }), []);

  // 短代码展开 + 图片网格分组：只跟正文内容有关，
  // 正文没变就不重算（这段是纯字符串处理，正文长了很吃 CPU）。
  const processedContent = useMemo(
    () => prepareArticle(content),
    [content],
  );

  // 整个 markdown 元素也缓存住：react-markdown 每次渲染都会
  // 重新 parse + runSync 整篇正文（7 KB 正文实测 ~6.8 ms/次）。
  // 元素引用不变时 React 会直接跳过这棵子树，连带解析一起省掉。
  // exifMap 进依赖：EXIF 到位后要重渲一次，正文里的图片才能拿到
  // 相机参数（components 工厂读的是 exifMapRef，父组件渲染时已更新）。
  const markdown = useMemo(() => (
    <ReactMarkdown
      remarkPlugins={articleRemarks}
      rehypePlugins={REHYPE_PLUGINS}
      components={components}
    >
      {processedContent}
    </ReactMarkdown>
  ), [processedContent, components, exifMap]);

  return (
    <div className="blog-prose" ref={setProseRef}>
      {markdown}
    </div>
  );
}
