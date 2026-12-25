import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { app } from './src-tauri/tauri.conf.json';

const host = process.env.TAURI_DEV_HOST;

// Tauri adds the policy of the app only to the files that it serves itself. In development those come from here,
// with a script of React in the page and a socket for the reload.
const { csp } = app.security;
const policy = Object.entries({
  ...csp, 'script-src': "'self' 'unsafe-inline'", 'connect-src': `${csp['connect-src']} ws://localhost:*`,
}).map((entry) => entry.join(' ')).join('; ');

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    headers: { 'Content-Security-Policy': policy },
    watch: { ignored: ['**/src-tauri/**', '**/sidecar/**'] },
  },
  worker: { format: 'es' },
  build: { target: 'safari15', chunkSizeWarningLimit: 4000 },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    globals: true,
    // Threads live inside the vitest process, so they die with it. The default forks pool leaves
    // orphaned `node (vitest N)` processes (~1.3 GB each) when the run is killed.
    pool: 'threads',
    poolOptions: { threads: { maxThreads: 2, minThreads: 1 } },
  },
});
