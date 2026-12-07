// The relay's NDJSON stream in a browser: one fetch held open, read line by
// line. A drop (network, sleep, silence past the keepalives) reconnects with
// backoff, resuming after the last message seen.

import type { Conn } from '../../types'
import { splitLines, subscribeUrl } from '../../hooks/protocol'

/** The relay keeps alive every 30 s (ntfy.sh: 45 s): silence this long means a dead link. */
const SILENT_MS = 100_000

export type Subscription = {
  relay: string
  code: string
  since: () => string | undefined
  onLine: (line: string) => void
  onConn: (c: Conn) => void
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  backoffMs?: number
}

export function subscribe(s: Subscription): () => void {
  const get = s.fetch ?? ((url, init) => fetch(url, init))
  const first = s.backoffMs ?? 1000
  let stopped = false
  let ctrl: AbortController | undefined
  let backoff = first

  const once = async () => {
    ctrl = new AbortController()
    const abort = ctrl
    let silence = setTimeout(() => abort.abort(), SILENT_MS)
    try {
      const res = await get(subscribeUrl(s.relay, s.code, s.since()), { signal: abort.signal })
      if (!res.ok || !res.body) return
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done || stopped) return
        clearTimeout(silence)
        silence = setTimeout(() => abort.abort(), SILENT_MS)
        backoff = first
        const { lines, rest } = splitLines(buffer + value)
        buffer = rest
        for (const line of lines) s.onLine(line)
      }
    } catch {
      // A drop: the loop reconnects.
    } finally {
      clearTimeout(silence)
    }
  }

  void (async () => {
    while (!stopped) {
      s.onConn('connecting')
      await once()
      if (stopped) return
      s.onConn('retrying')
      await new Promise(r => setTimeout(r, backoff))
      backoff = Math.min(backoff * 2, 30_000)
    }
  })()

  return () => {
    stopped = true
    ctrl?.abort()
  }
}
