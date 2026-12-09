import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative Pfade: die App laeuft unter einer Subdomain genauso wie unter einem Unterpfad.
  base: './',
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:3090', changeOrigin: false } },
  },
  build: { target: 'es2022', sourcemap: false },
  test: { environment: 'jsdom', include: ['test/**/*.test.ts'] },
});
