import { defineConfig } from 'vite'

// The game logic lives in ../hooks (shared with the Claude Code plugin).
// Pinned to web/tsconfig.json: the repo root's extends .claude-plugin/types,
// which only exists where Claude Code made it (not in CI).
export default defineConfig({
  tsconfig: 'tsconfig.json',
  server: { fs: { allow: ['..'] } },
  build: { outDir: 'dist', emptyOutDir: true },
})
