import { defineConfig } from 'vite';

// Project sites are served from https://<user>.github.io/<repo>/, so every
// generated asset URL has to carry the repo name as a prefix. Without it the
// deployed build requests /assets/index-*.js and gets a 404.
const BASE = '/shelf-life/';

export default defineConfig(({ command, isPreview }) => ({
  // Only the deployed build (and a preview of it) needs the prefix. The dev
  // server stays at "/" so `npm run verify` can keep talking to
  // http://localhost:5173/.
  base: command === 'build' || isPreview ? BASE : '/',
  server: {
    port: 5173,
    open: false,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
}));
