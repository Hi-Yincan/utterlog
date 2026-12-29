import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { compression } from 'vite-plugin-compression2';

// Separate build and origin. No admin shell, theme, service worker or script injection.
export default defineConfig({
  root: resolve(import.meta.dirname,'src/author'),
  base:'/',
  publicDir:false,
  plugins:[react(),compression({algorithm:'gzip',threshold:1024,deleteOriginalAssets:false})],
  build:{
    outDir:resolve(import.meta.dirname,'dist/author'),
    assetsDir:'assets',
    emptyOutDir:true,
    sourcemap:false,
  },
});
