import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Two build modes:
//   npm run build            -> self-contained bundle in dist/ (Docker, Netlify, Vercel, any static host)
//   npm run build:artifact   -> dist-artifact/: only TenderLens code; React, pdf.js, SheetJS and mammoth
//                               load from cdn.jsdelivr.net at pinned versions (used for the hosted demo)
export const CDN = {
  react: 'https://cdn.jsdelivr.net/npm/react@18.3.1/umd/react.production.min.js',
  reactDom: 'https://cdn.jsdelivr.net/npm/react-dom@18.3.1/umd/react-dom.production.min.js',
};

const cdnScripts = (): Plugin => ({
  name: 'cdn-scripts',
  transformIndexHtml: (html) =>
    html.replace('<script type="module"', `<script src="${CDN.react}"></script>\n<script src="${CDN.reactDom}"></script>\n<script type="module"`),
});

export default defineConfig(({ mode }) => {
  const artifact = mode === 'artifact';
  return {
    base: './',
    plugins: artifact ? [react({ jsxRuntime: 'classic' }), cdnScripts()] : [react()],
    define: {
      'import.meta.env.VITE_CDN': JSON.stringify(artifact ? '1' : ''),
      'import.meta.env.VITE_BUILD': JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'),
    },
    publicDir: artifact ? 'public-artifact' : 'public',
    build: artifact
      ? {
          outDir: 'dist-artifact',
          rollupOptions: {
            external: ['react', 'react-dom/client', 'react-dom'],
            output: { format: 'iife', inlineDynamicImports: true, globals: { react: 'React', 'react-dom/client': 'ReactDOM', 'react-dom': 'ReactDOM' } },
          },
        }
      : { outDir: 'dist', chunkSizeWarningLimit: 2000, assetsInlineLimit: 0 },
    server: { proxy: { '/api': 'http://localhost:8080' } },
  };
});
