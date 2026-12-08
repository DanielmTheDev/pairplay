# pairplay relay

A tiny Cloudflare Worker that speaks the slice of ntfy pairplay uses, without
ntfy.sh's per-IP daily message quota. One Durable Object per room topic keeps the
last 200 messages (12 h) in its storage, and its open connections.

- `POST /<topic>`: publish the body
- `GET /<topic>/json?since=<id>`: NDJSON stream (open, missed messages, live ones, keepalive every 30 s)
- `GET /<topic>/json?poll=1&since=<id>`: just the missed messages
- `GET /<topic>/ws?since=<id>`: WebSocket, one NDJSON line a frame; `ping` gets `pong` (the web client)

**Cost.** A Durable Object is billed for the time it is awake (free: about 28
object-hours a day). WebSockets hibernate, so a quiet one costs nothing. An
NDJSON stream keeps the object awake, so a room nobody acted in for 10 minutes
(pings and `here` do not count) goes idle: its streams end with an `idle` line,
and a stream asked for while idle gets what it missed, `idle`, and ends. The
plugin then checks back every 30 s and streams again as soon as anyone acts.

## Deploy (once, free plan)

```sh
cd relay
npm install
npx wrangler login     # free Cloudflare account
npm run deploy         # builds ../web, deploys relay + site: https://pairplay-relay.<you>.workers.dev
```

Then in both Claude sessions: `/coop relay https://pairplay-relay.<you>.workers.dev`
(or the host just shares the `/coop join CODE <url>` line it copies).

Free tier: 100k requests/day; a duel round is about 5. Anyone with the URL and a
room code can read that room, as with ntfy.sh.

Pushes to main deploy through `.github/workflows/deploy.yml`, given the repo
secrets `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers") and
`CLOUDFLARE_ACCOUNT_ID`.

## Develop

```sh
npm test               # pure core
npm run dev            # local relay + site on http://127.0.0.1:8787
npx wrangler dev --var IDLE_MS:3000   # rooms idle after 3 s, to try it
```
