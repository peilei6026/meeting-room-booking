import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const app = process.env.MF_APP || 'quadrant';
const globalName = `MF${app.toUpperCase()}`;

export default defineConfig({
  plugins: [react()],
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    lib: {
      entry: `src/apps/${app}/index.jsx`,
      name: globalName,
      formats: ['iife'],
      fileName: () => `${app}.js`,
    },
    outDir: '../public/assets/mf',
    emptyOutDir: false,
    minify: 'esbuild',
    target: 'es2020',
    cssCodeSplit: false,
    reportCompressedSize: false,
  },
});
