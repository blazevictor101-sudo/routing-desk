import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Deliberately not PORT: launchers and hosting tools set PORT to the port they expect the
// *web* server on. Reading it here would point the proxy at Vite itself.
const API_PORT = Number(process.env.API_PORT ?? 3001);

export default defineConfig({
  root: 'web',
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: false,
    // shared/ lives outside the Vite root.
    fs: { allow: ['..'] },
    proxy: {
      '/api': {
        // 127.0.0.1, not localhost: the API binds IPv4 loopback only, and on Windows
        // "localhost" resolves to ::1 first.
        target: `http://127.0.0.1:${API_PORT}`,
        changeOrigin: false,
        // When the API goes away mid-response (a restart, with the event stream open), the
        // proxy otherwise leaves the browser's side of the connection open: EventSource
        // never errors and the page believes a dead stream is live. Destroying the client
        // response makes the browser see the failure at once.
        configure: (proxy) => {
          proxy.on('proxyRes', (proxyRes, _request, response) => {
            proxyRes.on('close', () => {
              if (!response.writableEnded) response.destroy();
            });
          });
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
