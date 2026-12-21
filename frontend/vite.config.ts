import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const sharedSourceEntry = fileURLToPath(new URL('../packages/shared/src/index.ts', import.meta.url));
const monorepoRoot = fileURLToPath(new URL('..', import.meta.url));
const frontendCacheDir = fileURLToPath(new URL('../node_modules/.vite-frontend', import.meta.url));

export default defineConfig({
  cacheDir: frontendCacheDir,
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom', 'react-router-dom'],
    alias: {
      '@tendertrace/shared': sharedSourceEntry,
    },
  },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      'react-router-dom',
      'axios',
      'lucide-react',
      'ethers',
      'react-hook-form',
      '@hookform/resolvers/zod',
      'zod',
    ],
    exclude: ['@tendertrace/shared'],
  },
  server: {
    port: 5173,
    host: true,
    fs: {
      allow: [monorepoRoot],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        secure: false,
      },
      '/uploads': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
});
