// The relay link in a browser: a WebSocket, one NDJSON line a frame. The relay
// hibernates quiet sockets, so an open tab costs it nothing between moves.
// "ping" every pingMs is answered "pong" at the edge; a link silent for 2.5
// pings is dead (sleep, network switch) and is reopened, resuming after the
// last message seen.

import type { Conn } from '../../types'
import { topicFor } from '../../hooks/protocol'

export type Socket = {
  send(data: string): void
  close(): void
  onopen: (() => void) | null
  onmessage: ((e: { data: unknown }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
}

export type Connection = {
  relay: string
  code: string
  since: () => string | undefined
  onLine: (line: string) => void
  onConn: (c: Conn) => void
  makeSocket?: (url: string) => Socket
  backoffMs?: number
  pingMs?: number
}

export function socketUrl(relay: string, code: string, since?: string) {
  const base = `${relay.replace(/\/+$/, '').replace(/^http/, 'ws')}/${topicFor(code)}/ws`
  return since ? `${base}?since=${encodeURIComponent(since)}` : base
}

export function connect(c: Connection): () => void {
  const make = c.makeSocket ?? (url => new WebSocket(url) as unknown as Socket)
  const first = c.backoffMs ?? 1000
  const pingMs = c.pingMs ?? 30_000
  let backoff = first
  let stopped = false
  let socket: Socket | undefined
  let pinger: ReturnType<typeof setInterval> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let heard = Date.now()

  const open = () => {
    c.onConn('connecting')
    const s = make(socketUrl(c.relay, c.code, c.since()))
    socket = s
    heard = Date.now()
    s.onopen = () => {
      heard = Date.now()
      backoff = first
    }
    s.onmessage = e => {
      heard = Date.now()
      const data = String(e.data)
      if (data !== 'pong') c.onLine(data)
    }
    s.onerror = () => s.close()
    s.onclose = () => {
      if (socket !== s) return
      socket = undefined
      clearInterval(pinger)
      if (stopped) return
      c.onConn('retrying')
      retry = setTimeout(open, backoff)
      backoff = Math.min(backoff * 2, 30_000)
    }
    clearInterval(pinger)
    pinger = setInterval(() => {
      // A dead link may take long to report its close: count it closed now.
      if (Date.now() - heard > pingMs * 2.5) {
        s.close()
        return s.onclose?.()
      }
      try {
        s.send('ping')
      } catch {}
    }, pingMs)
  }

  open()
  return () => {
    stopped = true
    clearTimeout(retry)
    clearInterval(pinger)
    socket?.close()
  }
}
