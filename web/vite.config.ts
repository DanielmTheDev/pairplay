import { defineConfig } from 'vite'

// The game logic lives in ../hooks (shared with the Claude Code plugin).
export default defineConfig({
  server: { fs: { allow: ['..'] } },
  build: { outDir: 'dist', emptyOutDir: true },
})
