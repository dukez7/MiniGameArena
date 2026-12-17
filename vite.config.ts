import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:3000', ws: true } },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: { main: 'index.html', liquid: 'games/liquid/index.html', nut: 'games/nut/index.html', runner: 'games/runner/index.html', whack: 'games/whack/index.html', jigsaw: 'games/jigsaw/index.html', sumo: 'games/sumo/index.html', stack: 'games/stack/index.html', hook: 'games/hook/index.html', tower: 'games/tower/index.html', drift: 'games/drift/index.html' },
    },
  },
  worker: { format: 'es' },
});
