import { expect, test } from 'vitest'

import type { Envelope } from '../../hooks/protocol'
import { Link, refused, type Clock, type Deps } from './link'

/** Timers that only fire when the test moves time on. */
function fakeClock(): Clock & { advance(ms: number): void } {
  let t = 1_000_000
  let timers: { at: number; fn: () => void; every?: number }[] = []
  const add = (ms: number, fn: () => void, every?: number) => {
    const timer = { at: t + ms, fn, ...(every ? { every } : {}) }
    timers.push(timer)
    return () => void (timers = timers.filter(x => x !== timer))
  }
  return {
    now: () => t,
    after: (ms, fn) => add(ms, fn),
    every: (ms, fn) => add(ms, fn, ms),
    advance(ms) {
      const end = t + ms
      for (;;) {
        const next = timers.filter(x => x.at <= end).sort((a, b) => a.at - b.at)[0]
        if (!next) break
        t = next.at
        if (next.every) next.at += next.every
        else timers = timers.filter(x => x !== next)
        next.fn()
      }
      t = end
    },
  }
}

/** One relay in memory: every publish reaches every subscriber of the room. */
function fakeRelay() {
  const subs = new Map<string, Set<(line: string) => void>>()
  const sent: Envelope[] = []
  let n = 0
  return {
    sent,
    publish: async (code: string, body: string) => {
      sent.push(JSON.parse(body))
      const line = JSON.stringify({ event: 'message', id: `m${++n}`, message: body })
      for (const s of subs.get(code) ?? []) s(line)
      return { ok: true, status: 200 }
    },
    subscribe: (code: string, _since: () => string | undefined, onLine: (l: string) => void) => {
      const set = subs.get(code) ?? new Set()
      subs.set(code, set)
      set.add(onLine)
      onLine(JSON.stringify({ event: 'open' }))
      return () => void set.delete(onLine)
    },
  }
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0))
}

function player(id: string, name: string, clock: Clock, relay: ReturnType<typeof fakeRelay>) {
  const deps: Deps = {
    id,
    name,
    clock,
    publish: relay.publish,
    subscribe: relay.subscribe,
    random: n => new Uint8Array(n).fill(7),
    rand: () => 0.99,
    onChange: () => {},
  }
  return new Link(deps)
}

function pair() {
  const clock = fakeClock()
  const relay = fakeRelay()
  const host = player('h', 'alice', clock, relay)
  const guest = player('g', 'bob', clock, relay)
  return { clock, relay, host, guest }
}

test('hosting seats me and goes live', () => {
  const { host } = pair()
  const code = host.host()
  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  expect(host.room).toEqual({ code, role: 'host' })
  expect(Object.keys(host.duel.players)).toEqual(['h'])
  expect(host.conn).toBe('live')
})

test('a bad code is refused', () => {
  const { guest } = pair()
  expect(guest.join('nope')).toBeNull()
  expect(guest.room).toBeNull()
})

test('guest joins: host seats them and both see the same duel', async () => {
  const { clock, host, guest } = pair()
  const code = host.host()
  guest.join(code.toLowerCase())
  clock.advance(1500)
  await flush()
  expect(Object.keys(host.duel.players)).toEqual(['h', 'g'])
  expect(guest.duel).toEqual(host.duel)
  expect(Object.keys(host.peers)).toEqual(['g'])
  expect(Object.keys(guest.peers)).toEqual(['h'])
})

test('a round: both cast, the host resolves, the guest gets the result and both animate', async () => {
  const { clock, host, guest } = pair()
  guest.join(host.host())
  clock.advance(1500)
  await flush()
  expect(await guest.act({ kind: 'act', action: 'charge' })).toBe('charge sent to host')
  await flush()
  expect(host.duel.players.g?.picked).toBe(true)
  expect(guest.frame(clock.now()).view.myPick).toBe('charge')
  await host.act({ kind: 'act', action: 'fire' })
  await flush()
  expect(host.duel.round).toBe(2)
  expect(guest.duel).toEqual(host.duel)
  expect(guest.duel.players.g?.life).toBe(2)
  expect(host.frame(clock.now()).playing).toBe(true)
  expect(guest.frame(clock.now()).playing).toBe(true)
  clock.advance(10_000)
  expect(guest.frame(clock.now()).playing).toBe(false)
  expect(guest.log.at(-1)?.text).toMatch(/^round 1: .*bob -1/)
  expect(guest.log.at(-1)).toMatchObject({
    kind: 'round',
    round: {
      n: 1,
      picks: [
        { id: 'h', name: 'alice', action: 'fire' },
        { id: 'g', name: 'bob', action: 'charge' },
      ],
      hit: { id: 'g', name: 'bob', dmg: 1, stole: false },
      heals: [],
      life: [
        { id: 'h', name: 'alice', life: 3 },
        { id: 'g', name: 'bob', life: 2 },
      ],
    },
  })
})

test('an illegal cast is refused here, nothing sent', async () => {
  const { clock, relay, host, guest } = pair()
  guest.join(host.host())
  clock.advance(1500)
  await flush()
  const before = relay.sent.length
  expect(await guest.act({ kind: 'act', action: 'avatar' })).toMatch(/^avatar: /)
  expect(relay.sent.length).toBe(before)
})

test('no chat: the browser cannot send it, and drops what a terminal player sends', async () => {
  const { clock, host, guest } = pair()
  guest.join(host.host())
  clock.advance(1500)
  expect('say' in guest).toBe(false)
  await (guest as unknown as { send: (type: string, payload: unknown) => Promise<boolean> }).send('say', 'hi')
  await flush()
  expect(host.log.some(l => l.text === 'hi')).toBe(false)
})

test('leaving says bye and the other player drops them', async () => {
  const { clock, host, guest } = pair()
  guest.join(host.host())
  clock.advance(1500)
  await flush()
  guest.leave()
  await flush()
  expect(guest.room).toBeNull()
  expect(guest.conn).toBe('off')
  expect(host.peers).toEqual({})
})

test('a reload picks the room and the duel back up', async () => {
  const { clock, relay, host, guest } = pair()
  guest.join(host.host())
  clock.advance(1500)
  await flush()
  const saved = JSON.parse(JSON.stringify(host.snapshot()))
  host.detach()
  const again = player('h', 'alice', clock, relay)
  again.restore(saved)
  expect(again.room?.role).toBe('host')
  expect(again.duel).toEqual(host.duel)
  await guest.act({ kind: 'act', action: 'charge' })
  await flush()
  expect(again.duel.players.g?.picked).toBe(true)
})

test('a reload drops a chaos event the game no longer has', async () => {
  const { clock, relay, host, guest } = pair()
  guest.join(host.host())
  clock.advance(1500)
  await flush()
  const saved = JSON.parse(JSON.stringify(host.snapshot()))
  saved.duel.chaos = { event: 'eclipse', round: 1, until: 2, before: {} }
  host.detach()
  const again = player('h', 'alice', clock, relay)
  again.restore(saved)
  expect(again.duel.chaos).toBeUndefined()
  expect(Object.keys(again.duel.players)).toEqual(['h', 'g'])
})

test('a third visitor watches: not seated, told so, no cards', async () => {
  const { clock, relay, host, guest } = pair()
  const code = host.host()
  guest.join(code)
  clock.advance(1500)
  await flush()
  const third = player('x', 'carl', clock, relay)
  expect(third.spectating).toBe(false)
  third.join(code)
  clock.advance(1500)
  await flush()
  expect(Object.keys(host.duel.players)).toEqual(['h', 'g'])
  expect(third.spectating).toBe(true)
  expect(guest.spectating).toBe(false)
  expect(await third.act({ kind: 'act', action: 'charge' })).toBe('room full: you are watching')
})

test('restart mid-duel: one asks, the other accepts, both start over', async () => {
  const { clock, host, guest } = pair()
  guest.join(host.host())
  clock.advance(1500)
  await flush()
  await guest.act({ kind: 'act', action: 'charge' })
  await flush()
  await host.act({ kind: 'act', action: 'charge' })
  await flush()
  expect(host.duel.round).toBe(2)
  expect(await guest.act({ kind: 'restart' })).toBe('restart sent to host')
  await flush()
  expect(host.duel.restart).toBe('g')
  expect(guest.duel.restart).toBe('g')
  expect(await host.act({ kind: 'restart' })).toBe('restart')
  await flush()
  expect(host.duel.round).toBe(1)
  expect(guest.duel).toEqual(host.duel)
  expect(guest.duel.restart).toBeUndefined()
})

test('restart declined: the duel goes on', async () => {
  const { clock, host, guest } = pair()
  guest.join(host.host())
  clock.advance(1500)
  await flush()
  await host.act({ kind: 'restart' })
  await flush()
  expect(guest.duel.restart).toBe('h')
  await guest.act({ kind: 'decline' })
  await flush()
  expect(host.duel.restart).toBeUndefined()
  expect(guest.duel.restart).toBeUndefined()
})

test('look: a picked wizard reaches the other side, and is sent again once seated', async () => {
  const { clock, host, guest } = pair()
  const look = { figure: 2, coat: 3, head: 4 }
  // Picked before joining: sent as soon as the host has seated us.
  guest.setLook(look)
  guest.join(host.host())
  clock.advance(1500)
  await flush()
  clock.advance(1)
  await flush()
  expect(host.duel.players.g?.look).toEqual(look)
  expect(guest.duel.players.g?.look).toEqual(look)
  host.setLook({ figure: 0, coat: 1, head: 1 })
  await flush()
  expect(guest.duel.players.h?.look).toEqual({ figure: 0, coat: 1, head: 1 })
})

test('an emote reaches the other player and plays on both stages', async () => {
  const { clock, host, guest } = pair()
  guest.join(host.host())
  clock.advance(1500)
  await flush()
  expect(await guest.emote('laugh')).toBe(true)
  await flush()
  expect(guest.frame(clock.now()).view.emotes).toEqual({ g: { emote: 'laugh', t: 0 } })
  clock.advance(500)
  expect(host.frame(clock.now()).view.emotes).toEqual({ g: { emote: 'laugh', t: 500 } })
  clock.advance(5000)
  expect(host.frame(clock.now()).view.emotes).toBeUndefined()
})

test('emotes: spammed, each one replaces the last; not from a watcher, nothing made up', async () => {
  const { clock, relay, host, guest } = pair()
  const code = host.host()
  guest.join(code)
  clock.advance(1500)
  await flush()
  expect(await guest.emote('gg')).toBe(true)
  clock.advance(100)
  expect(await guest.emote('laugh')).toBe(true)
  await flush()
  expect(guest.frame(clock.now()).view.emotes).toEqual({ g: { emote: 'laugh', t: 0 } })
  expect(host.frame(clock.now()).view.emotes?.g?.emote).toBe('laugh')
  const third = player('x', 'carl', clock, relay)
  third.join(code)
  clock.advance(1500)
  await flush()
  expect(await third.emote('rude')).toBe(false)
  clock.advance(5000)
  await relay.publish(code, JSON.stringify({ v: 1, from: 'g', name: 'bob', type: 'emote', payload: { emote: 'moonwalk', at: clock.now() } }))
  await flush()
  expect(host.frame(clock.now()).view.emotes).toBeUndefined()
})

test('an old emote replayed after a reconnect does not play', async () => {
  const { clock, relay, host, guest } = pair()
  const code = host.host()
  guest.join(code)
  clock.advance(1500)
  await flush()
  await relay.publish(code, JSON.stringify({ v: 1, from: 'g', name: 'bob', type: 'emote', payload: { emote: 'gg', at: clock.now() - 60_000 } }))
  await flush()
  expect(host.frame(clock.now()).view.emotes).toBeUndefined()
  await relay.publish(code, JSON.stringify({ v: 1, from: 'g', name: 'bob', type: 'emote', payload: { emote: 'gg', at: clock.now() } }))
  await flush()
  expect(host.frame(clock.now()).view.emotes?.g?.emote).toBe('gg')
})

test('inDuel: both seated and nobody has won yet, from the first round on', async () => {
  const { clock, relay, host, guest } = pair()
  const code = host.host()
  expect(host.inDuel).toBe(false)
  guest.join(code)
  clock.advance(1500)
  await flush()
  expect(host.inDuel).toBe(true)
  expect(guest.inDuel).toBe(true)
  const third = player('x', 'carl', clock, relay)
  third.join(code)
  clock.advance(1500)
  await flush()
  expect(third.inDuel).toBe(false)
})

test('leaving, renaming and coming back to the same room renames the seat for both', async () => {
  const { clock, relay, host, guest } = pair()
  const code = host.host()
  guest.join(code)
  clock.advance(1500)
  await flush()
  guest.leave()
  await flush()
  const renamed = player('g', 'bobby', clock, relay)
  renamed.join(code)
  clock.advance(1500)
  await flush()
  expect(host.duel.players.g?.name).toBe('bobby')
  expect(renamed.duel.players.g?.name).toBe('bobby')
})

test('a guest reloading keeps their seat, not a watcher', async () => {
  const { clock, relay, host, guest } = pair()
  const code = host.host()
  guest.join(code)
  clock.advance(1500)
  await flush()
  await guest.act({ kind: 'act', action: 'charge' })
  await host.act({ kind: 'act', action: 'charge' })
  await flush()
  clock.advance(10_000)
  await flush()
  const saved = JSON.parse(JSON.stringify(guest.snapshot()))
  guest.detach()
  const again = player('g', 'bob', clock, relay)
  again.restore(saved)
  clock.advance(6000)
  await flush()
  expect(again.spectating).toBe(false)
  expect(again.duel.players.g).toBeDefined()
  expect(await again.act({ kind: 'act', action: 'charge' })).toBe('charge sent to host')
})

test('refused: a cast that went through says nothing, a refusal is worth a word', () => {
  for (const ok of ['charge', 'charge sent to host', 'restart sent to host', 'rematch']) expect(refused(ok)).toBe(false)
  for (const no of ['heal: on cooldown', 'room full: you are watching', 'Not in a room.', 'fire: not allowed now']) expect(refused(no)).toBe(true)
})
