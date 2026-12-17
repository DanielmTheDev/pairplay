# wizard duel web

The mana duel in a browser. Same game code (`../hooks/game.ts`, `scene.ts`,
`rules.ts`, `protocol.ts`) and same wire protocol as the Claude Code plugin, so
a browser player and a terminal player can share a room.

- Identity: a guest id per browser (`localStorage`, for a later sign-in to
  attach to) and a seat id per tab (`sessionStorage`: two tabs can play each
  other, a reload keeps the seat and, for the host, the duel).
- Invite: `https://<site>/#ABCD-EFGH`. A known name joins straight away.
- Link: a WebSocket the relay hibernates, so an open tab costs nothing between moves.
- Served by the relay worker (`../relay`, `[assets]`): one origin, one deploy.

```sh
npm ci
npm test          # vitest (*.spec.ts): link, ws, pixels
npm run dev       # vite on :5173, talks to the deployed relay (VITE_RELAY=… to override)
npm run build     # dist/, picked up by `cd ../relay && npm run deploy`
```
