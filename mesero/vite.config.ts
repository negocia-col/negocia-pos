// PRP-030 · Fase 5: build aparte y liviano de la página del mesero (Preact, sin
// Tailwind). Sale a mesero/dist y Rust lo embebe en el binario de la caja.
import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  root: __dirname,
  base: '/',
  resolve: { alias: { '@': path.resolve(__dirname, '../src') } },
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Android baratos con Chrome viejo.
    target: 'es2019',
    modulePreload: { polyfill: false },
    reportCompressedSize: true,
  },
});
