import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { compression } from 'vite-plugin-compression2';

// Inspect rendered modules and synchronous imports, not chunk names or magic byte limits.
// The editor uses text offsets. Full Markdown parsing and device approval belong to other screens.
const checkEntry: Plugin = {
  name: 'author-entry-dependencies',
  apply: 'build',
  generateBundle(_, bundle) {
    const seen = new Set<string>();
    const inspect = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const chunk = bundle[file];
      if (!chunk || chunk.type !== 'chunk') return;
      for (const [id, source] of Object.entries(chunk.modules)) {
        if (!source.renderedLength) continue;
        const path = id.replaceAll('\\', '/').split('?')[0]!;
        if (/\/node_modules\/(?:@openuidev|@ag-ui|react-markdown|micromark|mdast-util-from-markdown|parse5)\//.test(path)
          || /\/(?:author\/(?:Connect|Reader)\.tsx|shared\/api\/native\.ts)$/.test(path)) {
          this.error('作者首屏引入了仅供预览、授权或高级工具使用的模块，请改用按需加载。' + id);
        }
      }
      for (const dependency of chunk.imports) inspect(dependency);
    };
    for (const chunk of Object.values(bundle)) {
      if (chunk.type === 'chunk' && chunk.isEntry) inspect(chunk.fileName);
    }
  },
};

// Separate build and origin. No admin shell, theme, service worker or script injection.
export default defineConfig({
  root: resolve(import.meta.dirname,'src/author'),
  base:'/',
  publicDir:false,
  plugins:[react(),checkEntry,compression({algorithm:'gzip',threshold:1024,deleteOriginalAssets:false})],
  build:{
    outDir:resolve(import.meta.dirname,'dist/author'),
    assetsDir:'assets',
    emptyOutDir:true,
    sourcemap:false,
  },
});
