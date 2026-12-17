# wizard duel

The product is the browser game in `web/`, served with the relay by one Cloudflare Worker (`relay/`). The Claude Code mod (`hooks/register.tsx`, `/coop`) is legacy: keep it building, don't extend it. `hooks/game.ts`, `scene.ts`, `rules.ts`, `protocol.ts` are shared pure modules the web client imports.

## Rules

- Test-driven development: write failing test first (`web/src/*.spec.ts`, `relay/src/*.spec.ts`, shared logic in `hooks/*.test.ts`), see it fail, then implement, see it pass.
- End of each feature: give concise UAT steps for two browser windows (player 1 / player 2 actions + expected result); use a private window for player 2 (seat is per tab, guest id per browser).

## Dev loop

- `cd web && npm run dev` (vite, talks to the deployed relay), or `cd relay && npm run dev` (local relay + built site on :8787; `npx wrangler dev --var IDLE_MS:3000` for fast idling).
- Before handing off: `cd web && npm test && npx tsc -p .`, `cd relay && npm test && npx tsc -p .`; shared modules changed → `claude plugin test .` too.
- Push to `main` deploys (GitHub Actions → Cloudflare). Cost: Durable Objects bill awake time; never hold connections that keep a room awake (see `relay/README.md`).
