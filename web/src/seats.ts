// Which seat this browser holds in each room, so a tab that closed (or a browser
// that dropped it) can come back to its own seat instead of watching. A tab in the
// room keeps its claim fresh; a claim nobody keeps fresh is free for the next tab
// of this browser that opens the room. Two live tabs still get two seats.

type Store = { getItem(key: string): string | null; setItem(key: string, value: string): void }

const KEY = 'wizard-duel.seats'
/** A claim older than this: the tab that held it is gone. */
export const SEAT_STALE_MS = 10_000
/** How often a tab in a room renews its claim. */
export const SEAT_HOLD_MS = 3_000

type Claims = Record<string, { id: string; at: number }>

function read(store: Store): Claims {
  try {
    const raw = JSON.parse(store.getItem(KEY) ?? '{}') as unknown
    return raw && typeof raw === 'object' ? (raw as Claims) : {}
  } catch {
    return {}
  }
}

/** The seat to sit in for `code`: this browser's own if no open tab holds it, else a new one. */
export function claimSeat(store: Store, code: string, fresh: () => string, now: number): string {
  const c = read(store)[code]
  // `at` 0: released on the way out.
  return c && typeof c.id === 'string' && (c.at === 0 || now - c.at > SEAT_STALE_MS) ? c.id : fresh()
}

/** The seat an open tab of this browser keeps fresh in `code`; null: none. */
export function heldBy(store: Store, code: string, now: number): string | null {
  const c = read(store)[code]
  return c && typeof c.id === 'string' && c.at !== 0 && now - c.at <= SEAT_STALE_MS ? c.id : null
}

/** This tab sits in `code` as `id`: renewed while it stays. */
export function holdSeat(store: Store, code: string, id: string, now: number) {
  store.setItem(KEY, JSON.stringify({ ...read(store), [code]: { id, at: now } }))
}

/** Leaving the page: free the seat at once for the next tab, if it is still ours. */
export function releaseSeat(store: Store, code: string, id: string) {
  const all = read(store)
  if (all[code]?.id === id) store.setItem(KEY, JSON.stringify({ ...all, [code]: { id, at: 0 } }))
}
