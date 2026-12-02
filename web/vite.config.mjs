import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const app = process.env.MF_APP || 'quadrant';
const isVendor = app === 'vendor';
const globalName = `MF${app.toUpperCase()}`;

const externalDeps = ['react', 'react-dom', 'react-dom/client'];
const globals = {
  react: 'React',
  'react-dom': 'ReactDOM',
  'react-dom/client': 'ReactDOMClient',
};

export default defineConfig({
  plugins: [react()],
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    lib: isVendor
      ? {
          entry: 'src/vendor-entry.js',
          name: 'ReactVendor',
          formats: ['iife'],
          fileName: () => 'vendor.js',
        }
      : {
          entry: `src/apps/${app}/index.jsx`,
          name: globalName,
          formats: ['iife'],
          fileName: () => `${app}.js`,
        },
    outDir: isVendor ? '../public/assets' : '../public/assets/mf',
    emptyOutDir: false,
    minify: 'esbuild',
    target: 'es2020',
    cssCodeSplit: false,
    reportCompressedSize: false,
    rollupOptions: isVendor
      ? {}
      : {
          external: externalDeps,
          output: { globals },
        },
  },
});
