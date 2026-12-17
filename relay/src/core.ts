// Pure relay logic: the slice of ntfy that wizard duel uses, kept in memory per topic.

export type Message = { id: string; time: number; event: 'message'; topic: string; message: string }

export const MAX_KEPT = 200
export const MAX_BODY = 8192
export const KEEP_MS = 12 * 3600_000
export const KEEPALIVE_MS = 30_000
/**
 * A room nobody acted in for this long is idle: its streams close and new ones
 * get what they missed and an `idle` line instead of staying open. An open
 * stream keeps the Durable Object awake, and awake time is what it is billed for.
 */
export const IDLE_MS = 10 * 60_000

/** Envelope types that only say "still here": they keep no room awake. */
const CHATTER = new Set(['ping', 'here'])

/** Whether a published body counts as someone acting (not just presence). */
export function isActivity(body: string): boolean {
  try {
    const type = (JSON.parse(body) as { type?: unknown } | null)?.type
    return !(typeof type === 'string' && CHATTER.has(type))
  } catch {
    return true
  }
}

export function isIdle(lastActive: number, now: number, idleMs = IDLE_MS): boolean {
  return now - lastActive > idleMs
}

export function isTopic(raw: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(raw)
}

/** One NDJSON line, ntfy-shaped: seconds for `time`. */
export function line(ev: { event: 'open' | 'keepalive' | 'idle'; topic: string } | Message, now: number): string {
  const head = 'id' in ev ? {} : { id: ev.event, time: Math.floor(now / 1000) }
  return JSON.stringify({ ...head, ...ev }) + '\n'
}

/** A kept message as storage holds it: with the ms it arrived. */
export type Kept = Message & { at: number }

/** A topic's recent messages, oldest first. */
export class Log {
  private kept: Kept[] = []
  private n = 0

  /** Back from storage after the object slept: ids keep growing past these. */
  restore(kept: Kept[]) {
    this.kept = [...kept].sort((a, b) => (a.id < b.id ? -1 : 1))
    this.n = this.kept.length
  }

  /** The message, what storage should keep, and the ids it may forget. */
  add(topic: string, message: string, now: number): { msg: Message; stored: Kept; dropped: string[] } {
    const at = Math.max(now, this.kept.at(-1)?.at ?? 0)
    const id = `${at.toString(36)}${(this.n++).toString(36).padStart(4, '0')}`
    const msg: Message = { id, time: Math.floor(at / 1000), event: 'message', topic, message }
    const stored = { ...msg, at }
    this.kept.push(stored)
    const dropped = this.kept.length > MAX_KEPT ? this.kept.splice(0, this.kept.length - MAX_KEPT).map(m => m.id) : []
    return { msg, stored, dropped }
  }

  /** Ids older than KEEP_MS, dropped here; storage should forget them too. */
  expire(now: number): string[] {
    const old = this.kept.filter(m => now - m.at >= KEEP_MS).map(m => m.id)
    if (old.length) this.kept = this.kept.filter(m => now - m.at < KEEP_MS)
    return old
  }

  /** What a subscriber resuming from `since` missed: nothing new without it, all for `all` or an id no longer kept. */
  since(since: string | undefined, now: number): Message[] {
    this.expire(now)
    if (!since) return []
    const i = this.kept.findIndex(m => m.id === since)
    return this.kept.slice(i + 1).map(({ at: _at, ...m }) => m)
  }
}
