function escapeAttr(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function processGithubRepoLinks(text: string): string {
  const repoLinePattern = /^[ \t]{0,3}https?:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)(?:\/)?(?:[?#][^\s]*)?[ \t]*$/;
  const xPostLinePattern = /^[ \t]{0,3}(https?:\/\/(?:x\.com|twitter\.com|mobile\.twitter\.com)\/[^/\s]+\/status(?:es)?\/\d+(?:[/?#][^\s]*)?)[ \t]*$/i;
  let inFence = false;

  return text.split('\n').map(line => {
    const trimmed = line.trimStart();
    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;

    const match = line.match(repoLinePattern);
    if (match) {
      const cleanRepo = String(match[2] || '').replace(/\.git$/i, '');
      if (!match[1] || !cleanRepo) return line;

      const safeOwner = escapeAttr(String(match[1]));
      const safeRepo = escapeAttr(cleanRepo);
      const safeUrl = `https://github.com/${safeOwner}/${safeRepo}`;
      return `\n<div data-github-repo-card data-owner="${safeOwner}" data-repo="${safeRepo}" data-url="${safeUrl}"></div>\n`;
    }

    const xMatch = line.match(xPostLinePattern);
    if (xMatch) {
      return `\n<div data-x-post-embed data-url="${escapeAttr(xMatch[1]!)}"></div>\n`;
    }

    return line;
  }).join('\n');
}

// Detect consecutive markdown images and wrap in grid container
function processImageGrids(text: string): string {
  const imgPattern = /^\s*!\[([^\]]*)\]\(([^)]+)\)\s*$/;
  const lines = text.split('\n');
  const result: string[] = [];
  let group: { alt: string; src: string }[] = [];
  let pendingBlankAfterGroup = 0;

  const flushGroup = () => {
    if (group.length >= 2) {
      const imgs = group.map(g =>
        `<img data-grid-src="${escapeAttr(g.src)}" data-grid-alt="${g.alt.replace(/"/g, '&quot;')}" />`
      ).join('');
      result.push(`<div data-image-grid data-count="${group.length}">${imgs}</div>`);
      // Generated raw HTML blocks must be isolated from the following
      // markdown block. Without this blank line, a following `> quote`
      // is parsed as literal HTML text and renders as &gt;.
      result.push('');
    } else if (group.length === 1) {
      // Single image — keep as markdown
      result.push(`![${group[0]!.alt}](${group[0]!.src})`);
      if (pendingBlankAfterGroup > 0) result.push('');
    }
    group = [];
    pendingBlankAfterGroup = 0;
  };

  for (const line of lines) {
    const match = line.match(imgPattern);
    if (match) {
      group.push({ alt: match[1]!, src: match[2]! });
      pendingBlankAfterGroup = 0;
    } else if (line.trim() === '' && group.length > 0) {
      // Allow blank lines between consecutive images
      pendingBlankAfterGroup++;
      continue;
    } else {
      flushGroup();
      result.push(line);
    }
  }
  flushGroup();
  return result.join('\n');
}

// Process shortcodes in content
function processShortcodes(text: string): string {
  // [music platform="netease" id="xxx" title="xxx" artist="xxx" cover="xxx"][/music]
  text = text.replace(
    /\[music\s+platform="([^"]*)"\s+id="([^"]*)"\s+title="([^"]*)"\s+artist="([^"]*)"\s+cover="([^"]*)"\]\[\/music\]/g,
    (_, platform, id, title, artist, cover) => {
      const safePlatform = encodeURIComponent(platform);
      const safeId = encodeURIComponent(id);
      const streamUrl = id ? `/api/v1/music/proxy/${safePlatform}/songs/${safeId}/stream` : '';
      const coverUrl = cover || (id ? `/api/v1/music/proxy/${safePlatform}/songs/${safeId}/cover` : '');
      return `<div data-music-player data-platform="${platform}" data-id="${id}" data-title="${title}" data-artist="${artist}" data-cover="${coverUrl}" data-url="${streamUrl}"></div>`;
    }
  );
  // [moment id="123"][/moment]
  text = text.replace(/\[moment\s+id=(?:"([^"]+)"|'([^']+)'|([^\]\s]+))\]\s*\[\/moment\]/g, (_, doubleQuoted, singleQuoted, bare) => {
    const id = String(doubleQuoted || singleQuoted || bare || '').replace(/[^0-9]/g, '');
    return id ? `<div data-moment-embed data-id="${id}"></div>` : '';
  });
  // [video]url[/video]
  //
  // Embedded iframes don't expose their intrinsic aspect ratio, so we
  // pin them to 16:9 via aspect-ratio. The native <video> element DOES
  // expose its aspect ratio, so letting width:100% + height:auto do its
  // thing gives a letterbox-free, correctly proportioned player.
  text = text.replace(/\[video\]([\s\S]*?)\[\/video\]/g, (_, url) => {
    const u = url.trim();
    const ytMatch = u.match(/(?:v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    if (ytMatch) return `<iframe src="https://www.youtube.com/embed/${ytMatch[1]}" style="display:block;width:100%;aspect-ratio:16/9;border:none" allowfullscreen></iframe>`;
    const bvMatch = u.match(/(BV[a-zA-Z0-9]+)/);
    if (bvMatch) return `<iframe src="https://player.bilibili.com/player.html?bvid=${bvMatch[1]}&autoplay=0" style="display:block;width:100%;aspect-ratio:16/9;border:none" allowfullscreen></iframe>`;
    return `<video controls style="display:block;width:100%;height:auto"><source src="${escapeAttr(u)}" /></video>`;
  });
  // [collapse title="xxx"]content[/collapse]
  text = text.replace(/\[collapse\s+title="([^"]*)"\]\n?([\s\S]*?)\[\/collapse\]/g, (_, title, body) => {
    return `<details style="margin:16px 0;border:1px solid #e5e5e5"><summary style="padding:12px 16px;cursor:pointer;font-weight:500">${title}</summary><div style="padding:12px 16px;border-top:1px dashed #e5e5e5">${body}</div></details>`;
  });
  // [download title="xxx" desc="xxx" url="xxx"]
  // 视觉走全局 .md-download-card 样式（globals.css），主题可通过
  // CSS 变量 (--md-download-bg / --md-download-accent / --md-download-text)
  // override 配色。改样式只需改一处 globals.css，不再 inline 散落。
  text = text.replace(/\[download\s+title="([^"]*)"\s+desc="([^"]*)"\s+url="([^"]*)"\]/g, (_, title, desc, url) => {
    // 左侧 .md-download-icon 圆形下载 icon + 右侧按钮文字「立即下载」。
    // 右侧 .md-download-btn 是按钮不是链接，下划线 / favicon / 外链
    // icon 由下方 components.a 拦截 + globals.css `!important` 覆盖去掉。
    return `<div class="md-download-card"><div class="md-download-icon"><i class="fa-solid fa-download"></i></div><div class="md-download-info"><div class="md-download-title">${title}</div><div class="md-download-desc">${desc}</div></div><a class="md-download-btn" href="${url}" target="_blank" rel="noopener noreferrer">立即下载</a></div>`;
  });
  // [color=#hex]text[/color]
  text = text.replace(/\[color=([^\]]+)\]([\s\S]*?)\[\/color\]/g, (_, color, t) => {
    return `<span style="color:${color}">${t}</span>`;
  });
  // ==highlight== — editor inserts this shape but remarkGfm doesn't
  // understand it, so without this preprocess the ==...== would leak
  // out as literal text in the rendered post.
  text = text.replace(/==([^=\n]+?)==/g, (_, t) => `<mark>${t}</mark>`);
  // [grid cols=N]images[/grid]
  text = text.replace(/\[grid(?:\s+cols=(\d+))?\]([\s\S]*?)\[\/grid\]/g, (_, cols, body) => {
    const imgRe = /!\[([^\]]*)\]\(([^)]+)\)/g;
    const images: { alt: string; src: string }[] = [];
    let m;
    while ((m = imgRe.exec(body)) !== null) {
      images.push({ alt: m[1]!, src: m[2]! });
    }
    if (images.length === 0) return '';
    const colsAttr = cols ? ` data-cols="${cols}"` : '';
    const imgs = images.map(g =>
      `<img data-grid-src="${escapeAttr(g.src)}" data-grid-alt="${g.alt.replace(/"/g, '&quot;')}" />`
    ).join('');
    return `<div data-image-grid data-count="${images.length}"${colsAttr}>${imgs}</div>`;
  });
  return processGithubRepoLinks(text);
}
// Keep code verbatim when applying presentation-only shortcuts. Otherwise e.g.
// a JavaScript equality check or an example image can turn into markup inside a fence.
export function prepareArticle(text:string) {
  const lines=text.split('\n');
  const parts:string[]=[];
  let chunk:string[]=[];
  let fence='';
  const flush=()=>{
    if(chunk.length) parts.push(processShortcodes(processImageGrids(chunk.join('\n'))));
    chunk=[];
  };
  for(const line of lines) {
    const match=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if(fence){
      parts.push(line);
      if(match && match[1]!.startsWith(fence) && !match[2]!.trim()) fence='';
    } else if(match) {
      flush();
      fence=match[1]!;
      parts.push(line);
    } else chunk.push(line);
  }
  flush();
  return parts.join('\n');
}
