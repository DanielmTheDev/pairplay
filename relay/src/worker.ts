// wizard duel relay: a Cloudflare Worker speaking the slice of ntfy the plugin uses.
//   POST /<topic>                publish the body
//   GET  /<topic>/json?since=    NDJSON stream: open, missed messages, live ones, keepalives
//   GET  /<topic>/json?poll=1    just the missed messages
//   GET  /<topic>/ws?since=      WebSocket, one NDJSON line a frame; "ping" → "pong"
// One Durable Object per topic holds its log (in storage: it may sleep) and its
// connections. The object is billed for the time it is awake, so:
//   - WebSockets hibernate: an open but quiet one costs nothing.
//   - NDJSON streams keep it awake, so a room idle for IDLE_MS closes them, and
//     a stream asked for while idle gets what it missed and an `idle` line.

import { DurableObject } from 'cloudflare:workers'

import { KEEPALIVE_MS, Log, MAX_BODY, isActivity, isIdle, isTopic, line, type Kept } from './core.ts'

/** IDLE_MS: a shorter idle time, for local tests (`wrangler dev --var IDLE_MS:2000`). */
type Env = { ROOMS: DurableObjectNamespace<Room>; IDLE_MS?: string }

const CORS = { 'access-control-allow-origin': '*' }

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    const [topic, kind, ...rest] = url.pathname.split('/').filter(Boolean)
    if (!topic || !isTopic(topic) || rest.length || (kind && kind !== 'json' && kind !== 'ws')) return text(404, 'not found')
    const room = env.ROOMS.get(env.ROOMS.idFromName(topic))
    if (req.method === 'POST' && !kind) {
      const body = await req.text()
      if (body.length > MAX_BODY) return text(413, 'too large')
      return room.publish(topic, body)
    }
    if (req.method === 'GET' && kind === 'json') {
      const since = url.searchParams.get('since') ?? undefined
      return room.subscribe(topic, since, url.searchParams.has('poll'))
    }
    if (req.method === 'GET' && kind === 'ws') {
      if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return text(426, 'websocket only')
      return room.fetch(req)
    }
    return text(405, 'method not allowed')
  },
}

function text(status: number, body: string) {
  return new Response(body, { status, headers: CORS })
}

export class Room extends DurableObject<Env> {
  private log = new Log()
  private lastActive = 0
  private streams = new Set<WritableStreamDefaultWriter<Uint8Array>>()
  private beat: ReturnType<typeof setInterval> | undefined
  private enc = new TextEncoder()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Answered at the edge, without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
    void ctx.blockConcurrencyWhile(async () => {
      const kept = await ctx.storage.list<Kept>({ prefix: 'm:' })
      this.log.restore([...kept.values()])
      this.lastActive = (await ctx.storage.get<number>('active')) ?? 0
    })
  }

  async publish(topic: string, body: string): Promise<Response> {
    const now = Date.now()
    const { msg, stored, dropped } = this.log.add(topic, body, now)
    await this.ctx.storage.put(`m:${stored.id}`, stored)
    const gone = [...dropped, ...this.log.expire(now)]
    if (gone.length) await this.ctx.storage.delete(gone.map(id => `m:${id}`))
    if (isActivity(body)) await this.touch(now)
    this.broadcast(line(msg, now))
    return new Response(JSON.stringify(msg), { headers: { ...CORS, 'content-type': 'application/json' } })
  }

  async subscribe(topic: string, since: string | undefined, poll: boolean): Promise<Response> {
    const now = Date.now()
    // A first connection (no since) is someone arriving: that wakes the room.
    if (!since && !poll) await this.touch(now)
    const missed = this.log.since(since, now).map(m => line(m, now)).join('')
    const headers = { ...CORS, 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-cache, no-transform' }
    if (poll) return new Response(missed, { headers })
    if (isIdle(this.lastActive, now, this.idleMs)) return new Response(missed + line({ event: 'idle', topic }, now), { headers })
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    const w = writable.getWriter()
    void w.write(this.enc.encode(line({ event: 'open', topic }, now) + missed)).catch(() => this.drop(w))
    this.streams.add(w)
    this.beat ??= setInterval(() => this.tick(topic), KEEPALIVE_MS)
    return new Response(readable, { headers })
  }

  /** A WebSocket: hibernatable, so a quiet one does not keep the object awake. */
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const topic = url.pathname.split('/').filter(Boolean)[0] ?? ''
    const since = url.searchParams.get('since') ?? undefined
    const now = Date.now()
    if (!since) await this.touch(now)
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server)
    server.send(line({ event: 'open', topic }, now))
    for (const m of this.log.since(since, now)) server.send(line(m, now))
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage() {
    // Clients publish over POST; "ping" never gets here (auto-response).
  }

  async webSocketClose(ws: WebSocket, code: number) {
    ws.close(code === 1005 ? 1000 : code, 'bye')
  }

  private get idleMs() {
    return Number(this.env.IDLE_MS) || undefined
  }

  private async touch(now: number) {
    this.lastActive = now
    await this.ctx.storage.put('active', now)
  }

  /** Keepalive for the streams, and their end once the room went idle. */
  private tick(topic: string) {
    const now = Date.now()
    if (!isIdle(this.lastActive, now, this.idleMs)) return this.broadcast(line({ event: 'keepalive', topic }, now), false)
    const bytes = this.enc.encode(line({ event: 'idle', topic }, now))
    for (const w of [...this.streams]) {
      void w.write(bytes).catch(() => {})
      this.drop(w)
    }
  }

  private broadcast(text: string, sockets = true) {
    const bytes = this.enc.encode(text)
    for (const w of this.streams) w.write(bytes).catch(() => this.drop(w))
    if (!sockets) return
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text)
      } catch {}
    }
  }

  private drop(w: WritableStreamDefaultWriter<Uint8Array>) {
    this.streams.delete(w)
    void w.close().catch(() => {})
    if (this.streams.size === 0 && this.beat) {
      clearInterval(this.beat)
      this.beat = undefined
    }
  }
}
