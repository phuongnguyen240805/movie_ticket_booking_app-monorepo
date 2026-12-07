import path from 'path';
import process from 'node:process';
import { defineConfig, loadEnv } from 'vite';
import { fileURLToPath } from 'url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// 👇 Dòng này để thay thế __dirname
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// https://vite.dev/config/
export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, __dirname, ''), ...process.env };
  const apiOrigin = (env.VITE_BASE_URL || '').trim();
  if (command === 'build' && mode === 'production' && !apiOrigin) {
    throw new Error('Set VITE_BASE_URL to the deployed API origin before building production');
  }
  if (apiOrigin) {
    const url = new URL(apiOrigin);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('VITE_BASE_URL must be an API origin without /api, credentials, query or fragment');
    }
    if (command === 'build' && mode === 'production' && url.protocol !== 'https:') {
      throw new Error('Production VITE_BASE_URL must use HTTPS');
    }
  }
  return {
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: env.API_PROXY_TARGET || 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  };
});
