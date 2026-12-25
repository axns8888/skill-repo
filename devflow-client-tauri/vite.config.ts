import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'node:path';
export default defineConfig({
  plugins: [vue()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  clearScreen: false,
  server: { port: 51921, strictPort: false, proxy: { '/api': 'http://127.0.0.1:51922', '/health': 'http://127.0.0.1:51922' } },
  build: { outDir: 'dist', emptyOutDir: true }
});