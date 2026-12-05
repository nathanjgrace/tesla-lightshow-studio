import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? 'dev') },
  // GitHub Pages serves the site from /<repo-name>/.
  base: process.env.GITHUB_PAGES ? '/tesla-lightshow-studio/' : '/',
  // Agent worktrees live under .claude/; don't reload the dev server when they change.
  build: { chunkSizeWarningLimit: 800, rollupOptions: { output: { manualChunks: (id: string) => (id.includes('node_modules/three') ? 'three' : undefined) } } },
  server: { watch: { ignored: ['**/.claude/**'] } },
  test: {
    include: ['src/**/*.test.ts'],
  },
});
