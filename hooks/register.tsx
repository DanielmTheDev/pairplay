import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Action, Conn, Duel, LogLine, Peer, Player } from '../types'
import {
  ACTIONS,
  CHAOS_INFO,
  INITIAL_DUEL,
  MAX_MANA,
  acceptSnapshot,
  applyIntent,
  chaosNow,
  isAction,
  legal,
  seat,
  summary,
  whyNot,
  type Intent,
} from './game'
import {
  BOOK_COLS,
  BOOK_ROWS,
  CARD_COLS,
  CARD_PX_H,
  CARD_ROWS,
  CHAOS_MS,
  FRAME_MS,
  REMATCH_COLS,
  STAGE_PX_H,
  STAGE_ROWS,
  WHEEL_COLS,
  WHEEL_PX_H,
  WHEEL_ROWS,
  drawRuleCards,
  drawStage,
  drawWheel,
  encodeCells,
  roundMs,
  stageColumns,
  type StageView,
} from './scene'
import {
  CHATTER,
  IDLE_RETRY_MS,
  PING_MS,
  PROTOCOL,
  curlArgs,
  livePeers,
  makeRoomCode,
  normalizeRelay,
  normalizeRoomCode,
  parseLine,
  publishUrl,
  retryDelay,
  splitLines,
  subscribeUrl,
  type Envelope,
} from './protocol'
import type { CardsProps } from './cards'
import { CHAOS_LOOK, HELP, RULE_CARDS, RULE_PAGES, type RuleLine } from './rules'
import { notifiers } from './notify'

const PANE = 'wizard-duel'
type Card = { action: Action; label: string; hotkey: string }
// The pane's buttons, under their cards, each with its hotkey: the attacks, then the rest.
// Pass has no card: a plain button under them, for when nothing else is left.
const BUTTONS: Card[] = [
  { action: 'fire', label: 'fire', hotkey: '1' },
  { action: 'water', label: 'water', hotkey: '2' },
  { action: 'nature', label: 'nature', hotkey: '3' },
  { action: 'drain', label: 'drain', hotkey: 'd' },
  { action: 'charge', label: 'charge', hotkey: 'c' },
  { action: 'shield', label: 'shield', hotkey: 's' },
  { action: 'heal', label: 'heal', hotkey: 'h' },
  { action: 'avatar', label: 'avatar', hotkey: 'a' },
]
const CARDS_PER_ROW = 4

/** The button rows for a pane `columns` wide, wrapped to fit. */
function cardRows(columns: number) {
  const per = Math.max(1, Math.min(CARDS_PER_ROW, Math.floor(columns / CARD_COLS)))
  return Array.from({ length: Math.ceil(BUTTONS.length / per) }, (_, i) => BUTTONS.slice(i * per, (i + 1) * per))
}

/** Lines of the log the pane shows, right under the cards. */
const LOG_LINES = 2

/** Pane rows the duel needs besides the cards: header (as tall as the book and its key), round, stage, players, pass, the log, input. */
const DUEL_ROWS = BOOK_ROWS + 1 + 1 + 1 + STAGE_ROWS + 2 + 1 + 1 + LOG_LINES + 1
/** The chaos banner's rows: its frame, the event, its effect. */
const BANNER_ROWS = 4


const room = atom({ plugin: 'wizard-duel', key: 'room' } as const, null, { shape: 'room-1' })
const peers = atom({ plugin: 'wizard-duel', key: 'peers' } as const, {}, { shape: 'peers-1' })
const log = atom({ plugin: 'wizard-duel', key: 'log' } as const, [], { shape: 'log-1' })
const conn = atom({ plugin: 'wizard-duel', key: 'conn' } as const, 'off' as Conn)
// The relay chosen with `/coop relay` or a join link; null: the configured one.
const relayChoice = atom({ plugin: 'wizard-duel', key: 'relay' } as const, null, { shape: 'relay-1' })
const game = atom({ plugin: 'wizard-duel', key: 'game' } as const, INITIAL_DUEL, { shape: 'duel-4' })
// Host only: the round's hidden picks, never broadcast.
const picks = atom({ plugin: 'wizard-duel', key: 'picks' } as const, {})
// Guest only: what this player cast this round, for the icon over their head.
const mine = atom({ plugin: 'wizard-duel', key: 'mine' } as const, null)
// The rulebook page open in the pane, in place of the cards; null: the duel.
const rules = atom({ plugin: 'wizard-duel', key: 'rules' } as const, null)

type $ = EngineInterface

// Module state: starts over on every reload; the subscription restarts from `room`.
let configuredRelay = 'https://ntfy.sh'
// The relay in use, fixed when the link starts: a switch restarts the link.
let relay = configuredRelay
let me = ''
let myName = 'player'
let generation = 0
let stream: AsyncGenerator<unknown, unknown> | undefined
let pinger: { cancel(): void } | undefined
let backoffMs = 1000
// While the relay's room is idle: the timer for the next check, and its generation.
let idleCheck: { timer: { cancel(): void }; gen: number } | undefined
// Host: every change to the duel runs one at a time, in arrival order.
let hostQueue: Promise<unknown> = Promise.resolve()
// Guest: a cast not answered yet, resent a few times; `states` counts snapshots seen.
let pending: { intent: unknown; states: number; tries: number } | undefined
let statesSeen = 0
// The stage loop: one timer while in a room, blitting a frame each tick (idle
// stars and blinks, or the round in `anim`). Transient, so module variables.
let anim: { t0: number } | undefined
// A chaos event's animation, from t0: after the round that brought it.
let chaosAnim: { t0: number } | undefined
let loop: { cancel(): void } | undefined
let stageCols = 0
// The card rows the pane drew, for the loop to repaint; empty when it drew none.
let shownCards: Card[][] = []

async function addLog($: $, who: string, text: string, kind: LogLine['kind'] = 'info') {
  await update($, log, list => [...list, { t: Date.now(), who, text, kind }].slice(-200))
}

async function refreshStatus($: $) {
  const r = await read($, room)
  if (!r) return $.ui.status(undefined)
  const c = await read($, conn)
  const n = livePeers(await read($, peers), Date.now()).length
  $.ui.status(`coop ${r.code} · ${c === 'live' ? `${n} peer${n === 1 ? '' : 's'}` : c}`)
}

/** Publishes, retrying with backoff; false once it gave up or the room changed. Never throws. */
async function send($: $, type: string, payload?: unknown) {
  try {
    return await publish($, type, payload)
  } catch {
    return false
  }
}

async function relayOf($: $) {
  return (await read($, relayChoice)) ?? configuredRelay
}

async function publish($: $, type: string, payload?: unknown) {
  const r = await read($, room)
  if (!r) return false
  const gen = generation
  const env: Envelope = { v: PROTOCOL, from: me, name: myName, type, payload }
  for (let attempt = 0; ; attempt++) {
    let status = 0
    let why = ''
    try {
      const res = await $.http.fetch(publishUrl(relay, r.code), { method: 'POST', body: JSON.stringify(env) })
      if (res.ok) {
        // Acting woke the relay's room: stream again now, not at the next check.
        if (!CHATTER.has(type)) wake($)
        return true
      }
      status = res.status
      why = `HTTP ${res.status}${res.status === 429 ? ` (${relay} quota reached; both players: /coop relay <url>)` : ''}`
    } catch (err) {
      why = String(err)
    }
    const wait = retryDelay(attempt, status)
    if (wait === null) {
      await addLog($, 'relay', `send failed: ${why}`)
      return false
    }
    await $.clock.sleep(wait)
    if (gen !== generation) return false
  }
}

/** Marks the sender alive; true when it was not known yet. */
async function seen($: $, env: Envelope) {
  let isNew = false
  await update($, peers, all => {
    isNew = !all[env.from]
    return { ...all, [env.from]: { name: env.name, lastSeen: Date.now() } satisfies Peer }
  })
  return isNew
}

// Message types. A game adds its own cases here; the transport never changes.
async function handle($: $, env: Envelope) {
  switch (env.type) {
    case 'hello':
      if (await seen($, env)) {
        await addLog($, env.name, 'joined')
        $.ui.toast(`coop: ${env.name} joined`)
      }
      await send($, 'here')
      if (await isHost($)) await hostSeat($, env.from, env.name)
      return
    case 'here':
    case 'ping': {
      if (await seen($, env)) {
        await addLog($, env.name, 'is here')
        $.ui.toast(`coop: ${env.name} is here`)
      }
      // Pings carry the sender's duel seq: whoever is behind catches up.
      const theirs = (env.payload as { seq?: unknown } | undefined)?.seq
      if (typeof theirs !== 'number') return
      const ours = (await read($, game)).seq
      if (await isHost($)) {
        if (theirs < ours) void send($, 'state', await read($, game))
      } else if (theirs > ours) void send($, 'sync')
      return
    }
    case 'sync':
      if (await isHost($)) void send($, 'state', await read($, game))
      return
    case 'bye':
      await update($, peers, all => {
        const { [env.from]: _gone, ...rest } = all
        return rest
      })
      await addLog($, env.name, 'left')
      $.ui.toast(`coop: ${env.name} left`)
      return
    case 'say': {
      await seen($, env)
      const text = String(env.payload ?? '').slice(0, 500)
      await addLog($, env.name, text, 'chat')
      $.ui.toast(`${env.name}: ${text}`)
      return
    }
    case 'intent':
      await seen($, env)
      // Answered even when refused: the guest learns the truth either way.
      if (await isHost($) && !(await hostApply($, env.from, env.name, env.payload))) {
        void send($, 'state', await read($, game))
      }
      return
    case 'state':
      await seen($, env)
      if (!(await isHost($))) {
        statesSeen++
        const before = await read($, game)
        await update($, game, current => acceptSnapshot(current, env.payload))
        await onDuelChange($, before, await read($, game))
      }
      return
  }
}

async function isHost($: $) {
  return (await read($, room))?.role === 'host'
}

/** Runs host changes one after another: two at once would each miss the other's write. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = hostQueue.then(fn, fn)
  hostQueue = run.catch(() => {})
  return run
}

/** Seats a player (both, after a reload lost nothing but a seat) and broadcasts. */
function hostSeat($: $, id: string, name: string) {
  return serial(async () => {
    await update($, game, d => seat(d, me, myName) ?? d)
    await update($, game, d => seat(d, id, name) ?? d)
    void send($, 'state', await read($, game))
  })
}

/** The one place the duel changes: on the host, then broadcast as a snapshot. */
function hostApply($: $, id: string, name: string, intent: unknown) {
  return serial(() => hostApplyNow($, id, name, intent))
}

async function hostApplyNow($: $, id: string, name: string, intent: unknown) {
  await update($, game, d => seat(d, me, myName) ?? d)
  await update($, game, d => seat(d, id, name) ?? d)
  const before = await read($, game)
  const next = applyIntent({ duel: before, picks: await read($, picks) }, id, intent)
  if (!next) return null
  await update($, picks, () => next.picks)
  await update($, game, () => next.duel)
  // Not awaited: retries must not hold up the next change; seq orders them.
  void send($, 'state', next.duel)
  await onDuelChange($, before, next.duel)
  return next.duel
}

/** A round just resolved: play it. A first snapshot (joining late) is not replayed. */
async function onDuelChange($: $, before: Duel, after: Duel) {
  if (before.seq === 0 || !after.last || after.last.round === before.last?.round) return
  // The summary waits for the death to play out: no spoilers.
  if (after.winner !== undefined && before.winner === undefined) {
    $.clock.after(roundMs(after), () => void quietly(() => addLog($, 'game', summary(after))))
  }
  // Once the round has played: into the log, the game's history, and a notification.
  $.clock.after(roundMs(after), () => void quietly(() => announce($, after)))
  const now = await $.clock.now()
  // Chaos that struck with this round plays once the round has.
  const ch = after.chaos
  if (ch && ch.round === after.round && ch.round !== before.chaos?.round) {
    chaosAnim = { t0: now + roundMs(after) }
    $.clock.after(roundMs(after), () =>
      void quietly(async () => {
        const info = CHAOS_INFO[ch.event]
        await addLog($, 'chaos', `${info.name}: ${info.effect}`)
        $.ui.toast(`${CHAOS_LOOK[ch.event].icon} ${info.name}!`)
      }),
    )
  }
  anim = { t0: now }
  startLoop($)
  await tick($)
}

async function announce($: $, d: Duel) {
  const text = roundText(d) + (d.winner !== undefined ? ` · ${nameOf(d, d.winner)} wins!` : '')
  await addLog($, '⚔', text)
  await notify($, text)
}

/** A notification by the system's own notifier, else the terminal's, else a toast at least. */
async function notify($: $, text: string) {
  const windows = (await $.env.get('OS')) === 'Windows_NT'
  for (const n of notifiers('wizard duel', text, windows)) {
    try {
      if ((await $.process.run(n.argv, n.env ? { env: n.env } : {})).exitCode === 0) return
    } catch {}
  }
  const sent = await $.ui.notify(text, { title: 'wizard duel' }).catch(() => ({ isSent: false }))
  if (!sent.isSent) $.ui.toast(text)
}

function startLoop($: $) {
  loop ??= $.clock.every(FRAME_MS, () => void quietly(() => tick($)))
}

function stopLoop() {
  loop?.cancel()
  loop = undefined
  anim = undefined
  chaosAnim = undefined
}

async function stageView($: $, d: Duel): Promise<StageView> {
  const now = await $.clock.now()
  const t = anim ? now - anim.t0 : undefined
  let myPick: Action | undefined
  if (d.players[me]?.picked) {
    if (await isHost($)) myPick = (await read($, picks))[me]
    else {
      const m = await read($, mine)
      if (m?.round === d.round) myPick = m.action
    }
  }
  const ct = chaosAnim ? now - chaosAnim.t0 : undefined
  const chaosT = ct !== undefined && ct >= 0 && ct < CHAOS_MS ? ct : undefined
  return { me, now, ...(t !== undefined ? { t } : {}), ...(myPick ? { myPick } : {}), ...(chaosT !== undefined ? { chaosT } : {}) }
}

async function tick($: $) {
  if (!stageCols) return
  const d = await read($, game)
  const view = await stageView($, d)
  if (anim && view.t !== undefined && view.t >= roundMs(d)) {
    // The round has played: settle on the drawing that shows its result.
    anim = undefined
    $.ui.invalidate('ui.render')
    return
  }
  if (chaosAnim && !anim && view.now - chaosAnim.t0 >= CHAOS_MS) {
    chaosAnim = undefined
    $.ui.invalidate('ui.render')
    return
  }
  // Denied while the pane is closed: nothing to paint, the loop just idles.
  await $.ui.blit({ requestId: PANE, key: 'stage', cells: encodeCells(drawStage(d, stageCols, view), stageCols, STAGE_PX_H) })
}

async function act($: $, intent: Intent) {
  if (!(await read($, room))) return 'Not in a room.'
  const duel = await read($, game)
  const p = duel.players[me]
  if (intent.kind === 'act') {
    const why = p ? whyNot(p, intent.action, { duel }) : 'not seated'
    if (why) return `${describe(intent)}: ${why}`
  }
  if (!(await isHost($))) {
    if (intent.kind === 'act') {
      const action = intent.action
      const round = duel.round
      await update($, mine, () => ({ round, action }))
    }
    pending = { intent, states: statesSeen, tries: 0 }
    $.clock.after(RESEND_MS, () => void quietly(() => resend($)))
    void send($, 'intent', intent)
    return `${describe(intent)} sent to host`
  }
  const d = await hostApply($, me, myName, intent)
  if (!d) return `${describe(intent)}: not allowed now`
  return d.last && d.last.round === d.round - 1 && intent.kind === 'act' ? `${describe(intent)}, round resolves…` : describe(intent)
}

const RESEND_MS = 3000

/** For timer callbacks: one that fails (the session is ending) has nobody to tell. */
async function quietly(fn: () => Promise<unknown>) {
  try {
    await fn()
  } catch {}
}

/** No snapshot since the cast went out: say it again, a few times at most. */
async function resend($: $) {
  const p = pending
  if (!p || statesSeen > p.states) {
    pending = undefined
    return
  }
  if (p.tries >= 3) {
    pending = undefined
    await addLog($, 'relay', 'host did not answer; try again')
    return
  }
  p.tries++
  void send($, 'intent', p.intent)
  $.clock.after(RESEND_MS, () => void quietly(() => resend($)))
}

function describe(intent: Intent) {
  return intent.kind === 'act' ? intent.action : 'rematch'
}

function nameOf(d: Duel, id: string) {
  return id === me ? myName : (d.players[id]?.name ?? '?')
}

function roundText(d: Duel) {
  if (!d.last) return ''
  const { round, picks: p, loser, dmg, stole, healed } = d.last
  const vs = Object.entries(p).map(([id, a]) => `${nameOf(d, id)} ${a}`).join(' vs ')
  const what = [
    ...(loser ? [`${nameOf(d, loser)} -${dmg}${stole ? ', 1 mana stolen' : ''}`] : []),
    ...Object.entries(healed).map(([id, n]) => `${nameOf(d, id)} +${n}`),
  ]
  return `round ${round}: ${vs} → ${what.length ? what.join(', ') : 'no damage'}`
}

/** The timers that lock a move, each after a separator. */
function timers(p: Player) {
  const timers = [
    ...(p.shieldCooldown > 0 ? [`shield in ${p.shieldCooldown}`] : []),
    ...(p.drainCooldown > 0 ? [`drain in ${p.drainCooldown}`] : []),
    ...(p.healCooldown > 0 ? [`heal in ${p.healCooldown}`] : []),
    ...(p.avatarRounds > 0 ? [`avatar ${p.avatarRounds} round${p.avatarRounds === 1 ? '' : 's'}`] : []),
    ...(p.avatarCooldown > 0 ? [`avatar in ${p.avatarCooldown}`] : []),
  ]
  return timers.map(x => ` · ${x}`).join('')
}

function mana(p: Player) {
  return '◆'.repeat(Math.max(0, p.mana)) + '◇'.repeat(Math.max(0, MAX_MANA - p.mana))
}

async function onEnvelope($: $, id: string, env: Envelope) {
  await update($, room, r => (r ? { ...r, lastId: id } : r))
  if (env.from === me) return
  await handle($, env)
  await refreshStatus($)
}

// One curl per room: ntfy streams NDJSON down one open connection (true push,
// one request instead of polling). A reconnect resumes from the last message id.
async function subscribe($: $, gen: number) {
  const r = await read($, room)
  if (!r || gen !== generation) return
  await update($, conn, () => 'connecting')
  await refreshStatus($)
  const child = $.process.spawn({
    argv: curlArgs(subscribeUrl(relay, r.code, r.lastId)),
  })
  stream = child
  let buffer = ''
  let idle = false
  try {
    for await (const { stream: pipe, text } of child) {
      if (gen !== generation) break
      if (pipe !== 'stdout') continue
      const { lines, rest } = splitLines(buffer + text)
      buffer = rest
      for (const line of lines) {
        const msg = parseLine(line)
        if (msg.kind === 'open') {
          backoffMs = 1000
          await update($, conn, () => 'live')
          await refreshStatus($)
        } else if (msg.kind === 'idle') {
          idle = true
        } else if (msg.kind === 'message') {
          await onEnvelope($, msg.id, msg.env)
        }
      }
    }
  } catch (err) {
    if (gen === generation) await addLog($, 'relay', `stream error: ${String(err)}`)
  }
  if (gen !== generation) return
  if (idle) {
    // Not a failure: the room is quiet. Check back calmly; acting wakes it sooner.
    backoffMs = 1000
    await update($, conn, () => 'idle')
    await refreshStatus($)
    idleCheck = { gen, timer: $.clock.after(IDLE_RETRY_MS, () => wake($)) }
    return
  }
  await update($, conn, () => 'retrying')
  await refreshStatus($)
  const wait = backoffMs
  backoffMs = Math.min(backoffMs * 2, 30_000)
  $.clock.after(wait, () => void quietly(() => subscribe($, gen)))
}

/** Ends an idle wait: streams again right away. */
function wake($: $) {
  const w = idleCheck
  if (!w) return
  idleCheck = undefined
  w.timer.cancel()
  if (w.gen === generation) void quietly(() => subscribe($, w.gen))
}

function stop() {
  generation++
  idleCheck?.timer.cancel()
  idleCheck = undefined
  stopLoop()
  pending = undefined
  pinger?.cancel()
  pinger = undefined
  void stream?.return(undefined)
  stream = undefined
}

async function start($: $) {
  stop()
  relay = await relayOf($)
  const gen = generation
  backoffMs = 1000
  void quietly(() => subscribe($, gen))
  // Announce once the stream had a moment to open, so the answer isn't missed.
  $.clock.after(1500, () => void send($, 'hello'))
  startLoop($)
  const ping = () => {
    void quietly(async () => void send($, 'ping', { seq: (await read($, game)).seq }))
    void quietly(() => refreshStatus($))
  }
  // One ping soon after connecting, so whoever is behind catches up; then rarely.
  $.clock.after(FIRST_PING_MS, () => gen === generation && ping())
  pinger = $.clock.every(PING_MS, ping)
}

const FIRST_PING_MS = 5000

/** Switches to room `code`; answers a message when nothing changed. */
async function enter($: $, code: string, role: 'host' | 'guest') {
  const current = await read($, room)
  if (current?.code === code) return `Already in room ${code}.`
  if (current) await send($, 'bye')
  const verb = role === 'host' ? 'hosting' : 'joined'
  await update($, room, () => ({ code, role }))
  await update($, game, () => (role === 'host' ? (seat(INITIAL_DUEL, me, myName) ?? INITIAL_DUEL) : INITIAL_DUEL))
  await update($, picks, () => ({}))
  await update($, peers, () => ({}))
  await addLog($, 'you', `${verb} room ${code}`)
  await start($)
  void $.ui.open({ id: PANE, title: 'Co-op' })
  return null
}

async function leave($: $) {
  const r = await read($, room)
  if (!r) return 'Not in a room.'
  await send($, 'bye')
  stop()
  await update($, room, () => null)
  await update($, peers, () => ({}))
  await update($, conn, () => 'off')
  await addLog($, 'you', `left room ${r.code}`)
  $.ui.status(undefined)
  return `Left room ${r.code}.`
}

async function say($: $, text: string) {
  if (!(await read($, room))) return 'Not in a room. /coop host or /coop join <code> first.'
  await addLog($, myName, text, 'chat')
  return (await send($, 'say', text)) ? `sent: ${text}` : 'Send failed, see pane.'
}

/** Opens the rulebook at its first page, or closes it. */
async function toggleRules($: $) {
  await update($, rules, page => (page === null ? 0 : null))
}

/** The rows of `items` that fit a pane `columns` wide, CARDS_PER_ROW at most. */
function rowsOf<T>(items: T[], columns: number) {
  const per = Math.max(1, Math.min(CARDS_PER_ROW, Math.floor(columns / CARD_COLS)))
  return Array.from({ length: Math.ceil(items.length / per) }, (_, i) => items.slice(i * per, (i + 1) * per))
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export const register: Register = (on, options) => {
  configuredRelay = normalizeRelay(String(options.relayUrl || '')) ?? 'https://ntfy.sh'
  // A fresh activation owns nothing of an earlier one's timers or queue.
  stop()
  hostQueue = Promise.resolve()
  statesSeen = 0

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    me = await $.session.id()
    myName = String(options.playerName || (await $.env.get('USER')) || 'player').slice(0, 24)
    await $.command.register({
      name: 'coop',
      description: 'Co-op link: host | join <code> | say <text> | leave',
    })
    // A reload or resumed session picks the room back up.
    if (await read($, room)) await start($)
    else await update($, conn, () => 'off')
    return started
  })

  on('session.end', async ($, e, next) => {
    stopLoop()
    if (await read($, room)) await send($, 'bye')
    stop()
    return next(e)
  })

  on('command.run', { command: 'coop' }, async ($, e) => {
    const [verb = '', ...rest] = e.args.trim().split(/\s+/)
    const arg = rest.join(' ')
    switch (verb.toLowerCase()) {
      case '':
        await $.ui.open({ id: PANE, title: 'Co-op', focus: true })
        return { text: (await read($, room)) ? 'Co-op pane opened.' : HELP }
      case 'host': {
        const code = makeRoomCode(crypto.getRandomValues(new Uint8Array(8)))
        await enter($, code, 'host')
        const relay = await relayOf($)
        const join = relay === configuredRelay ? `/coop join ${code}` : `/coop join ${code} ${relay}`
        await $.ui.copy({ text: join })
        return { text: `Hosting room ${code} · other player: ${join} (copied)` }
      }
      case 'join': {
        const [raw = '', url] = rest
        const code = normalizeRoomCode(raw)
        if (!code) return { text: `Bad room code "${raw}". Expected XXXX-XXXX.` }
        if (url !== undefined) {
          const relay = normalizeRelay(url)
          if (!relay) return { text: `Bad relay "${url}". Expected an http(s) URL.` }
          await update($, relayChoice, () => relay)
        }
        return { text: (await enter($, code, 'guest')) ?? `Joining room ${code}…` }
      }
      case 'relay': {
        if (!arg) return { text: `relay: ${await relayOf($)}` }
        const relay = arg === 'default' ? null : normalizeRelay(arg)
        if (relay === null && arg !== 'default') return { text: `Bad relay "${arg}". Expected an http(s) URL, or default.` }
        await update($, relayChoice, () => relay)
        // A room in progress moves over: both players have to switch.
        if (await read($, room)) await start($)
        return { text: `relay set: ${await relayOf($)}` }
      }
      case 'say':
        return { text: arg ? await say($, arg) : 'Nothing to say.' }
      case 'leave':
        return { text: await leave($) }
      case 'cast': {
        const action = arg.toLowerCase()
        if (!isAction(action)) return { text: `Cast what? ${ACTIONS.join(', ')}.` }
        return { text: await act($, { kind: 'act', action }) }
      }
      case 'rematch':
        return { text: await act($, { kind: 'rematch' }) }
      case 'rules':
        await update($, rules, () => 0)
        await $.ui.open({ id: PANE, title: 'Co-op', focus: true })
        return { text: 'Rulebook opened in the pane (b closes it).' }
      default: {
        const action = verb.toLowerCase()
        if (isAction(action)) return { text: await act($, { kind: 'act', action }) }
        return { text: HELP }
      }
    }
  })

  // A click on a card (./cards.tsx): cast it, or ask for the rematch.
  on('ui.message', async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const data = e.data as { action?: unknown; rematch?: unknown; rules?: unknown } | null
    if (e.element === 'rematch' && data?.rematch === true) await act($, { kind: 'rematch' })
    else if (e.element === 'book' && data?.rules === true) await toggleRules($)
    else if (e.element.startsWith('cards-') && isAction(data?.action)) await act($, { kind: 'act', action: data.action })
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    const Raster = 'Raster' in els ? els.Raster : undefined
    // The clickable cards: a surface module of their own (./cards.tsx).
    const Client = 'Client' in els ? els.Client : undefined
    // Mobile draws no field: chat there via /coop say.
    const Input = 'Input' in els ? els.Input : undefined
    const r = await read($, room)
    const c = await read($, conn)
    const live = livePeers(await read($, peers), Date.now())
    const lines = await read($, log)
    const g = await read($, game)
    const playing = anim !== undefined
    const view = await stageView($, g)
    stageCols = Raster ? stageColumns(e.props.bodyColumns) : 0
    const color = (id: string) => (id === Object.keys(g.players)[0] ? '#7f9cff' : '#ff6f86')
    const you = g.players[me]
    const ctx = { duel: g }
    // The rulebook takes the cards' place while it is open.
    const page = await read($, rules)
    const book = page === null ? null : (RULE_PAGES[page] ?? RULE_PAGES[0]!)
    const buttons = r && g.winner === undefined && !book ? cardRows(e.props.bodyColumns) : []
    // The event happening now, in a banner under the stage: from its strike until its last round has played.
    const event = chaosNow(g, playing)
    // Cards only where they fit: on a short pane the buttons alone, under the stage.
    const cardsFit = !e.viewport || e.viewport.rows >= DUEL_ROWS + (event ? BANNER_ROWS : 0) + buttons.length * (CARD_ROWS + 1)
    shownCards = Client && cardsFit ? buttons : []
    const logLines = r ? lines.slice(-LOG_LINES) : []
    const now = await $.clock.now()
    const spans = (l: RuleLine) =>
      l.length === 0 ? (
        <Text> </Text>
      ) : (
        <Text>
          {l.map(s => (
            <Text {...(s.color ? { color: s.color } : {})} {...(s.bold ? { bold: true } : {})} {...(s.dim ? { dimColor: true } : {})}>
              {s.text}
            </Text>
          ))}
        </Text>
      )

    return (
      <Box flexDirection="column">
        <Box flexDirection="row">
          <Box flexDirection="column" flexGrow={1}>
            <Text bold>
              {r ? `Room ${r.code}` : 'No room'} <Text dimColor>· {c} · you are {myName}</Text>
            </Text>
            <Text dimColor>
              {live.length === 0 ? 'waiting for the other player…' : `with: ${live.map(([, p]) => p.name).join(', ')}`}
            </Text>
          </Box>
          {/* The rulebook's button: a book that opens, and its key under it. */}
          <Box flexDirection="column" alignItems="center" flexShrink={0}>
            {Client && (
              <Client key="book" module="./cards.tsx" width={BOOK_COLS} height={BOOK_ROWS} props={{ kind: 'book', open: !!book } satisfies CardsProps} />
            )}
            <Button key="rules" label={book ? 'back to the duel' : 'rules'} hotkey="b" plain onPress={() => void toggleRules($)} />
          </Box>
        </Box>
        {book && (
          <Box flexDirection="column" marginTop={1}>
            <Text>
              <Text bold color="#e8b830">
                📖 Rulebook
              </Text>
              <Text dimColor> · {book.title}</Text>
            </Text>
            <Box flexDirection="row" flexWrap="wrap">
              {RULE_PAGES.map((p, i) => (
                <Box marginRight={2} flexShrink={0}>
                  <Button
                    key={`page-${i + 1}`}
                    label={p.title}
                    hotkey={String(i + 1)}
                    plain
                    {...(p === book ? {} : { dimColor: true })}
                    onPress={() => void update($, rules, () => i)}
                  />
                </Box>
              ))}
            </Box>
            {Raster &&
              book.art === 'cards' &&
              rowsOf(RULE_CARDS, e.props.bodyColumns).map((row, i) => (
                <Raster
                  key={`rule-cards-${i}`}
                  columns={row.length * CARD_COLS}
                  rows={CARD_ROWS}
                  cells={encodeCells(drawRuleCards(row, now), row.length * CARD_COLS, CARD_PX_H)}
                />
              ))}
            {Raster && book.art === 'wheel' && (
              <Raster key="rule-wheel" columns={WHEEL_COLS} rows={WHEEL_ROWS} cells={encodeCells(drawWheel(), WHEEL_COLS, WHEEL_PX_H)} />
            )}
            {book.lines.map(spans)}
          </Box>
        )}
        {r && !book && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>
              {playing ? `round ${g.round - 1}…` : g.winner ? `${nameOf(g, g.winner)} wins!` : `round ${g.round}`}{' '}
              <Text dimColor>· {r.role ?? 'guest'}</Text>
            </Text>
            {Raster && (
              <Raster
                key="stage"
                columns={stageCols}
                rows={STAGE_ROWS}
                cells={encodeCells(drawStage(g, stageCols, view), stageCols, STAGE_PX_H)}
              />
            )}
            {event && (
              <Box key="chaos" flexDirection="column" borderStyle="round" borderColor={CHAOS_LOOK[event].color} paddingX={1}>
                <Text bold color={CHAOS_LOOK[event].color}>
                  {`${CHAOS_LOOK[event].icon} ${CHAOS_INFO[event].name}`}
                </Text>
                <Text>{capitalize(CHAOS_INFO[event].effect)}</Text>
              </Box>
            )}
            {Object.entries(g.players).map(([id, p]) =>
              Raster ? (
                <Text>
                  <Text color={color(id)} bold>{id === me ? `${p.name} (you)` : p.name}</Text>{' '}
                  <Text dimColor>{playing || g.winner ? '' : p.picked ? '✦ ' : '… '}</Text>
                  <Text color="#3de0f0" bold>{mana(p)}</Text>
                  <Text color="#ff6b6b">{timers(p)}</Text>
                </Text>
              ) : (
                <Text>
                  {id === me ? 'you' : p.name}: {'♥'.repeat(Math.max(0, p.life))}
                  {'♡'.repeat(Math.max(0, 3 - p.life))} {mana(p)}{timers(p)}{' '}
                  <Text dimColor>{p.picked ? 'picked' : g.winner ? '' : 'thinking…'}</Text>
                </Text>
              ),
            )}
            {g.winner ? (
              <Box flexDirection="column">
                {Client && cardsFit && (
                  <Client key="rematch" module="./cards.tsx" width={REMATCH_COLS} height={CARD_ROWS} props={{ kind: 'rematch' } satisfies CardsProps} />
                )}
                <Button key="rematch" label="⚔ rematch" hotkey="r" onPress={() => void act($, { kind: 'rematch' })} />
              </Box>
            ) : (
              buttons.map((row, i) => (
                <Box flexDirection="column">
                  {Client && shownCards.length > 0 && (
                    <Client
                      key={`cards-${i}`}
                      module="./cards.tsx"
                      width={row.length * CARD_COLS}
                      height={CARD_ROWS}
                      props={
                        {
                          kind: 'cards',
                          actions: row.map(b => b.action),
                          player: you ?? null,
                          duel: g,
                          pressable: row.map(b => b.action).filter(a => you && legal(you, a, ctx)),
                        } satisfies CardsProps
                      }
                    />
                  )}
                  <Box flexDirection="row">
                    {row.map(b => (
                      <Box width={CARD_COLS} flexShrink={0}>
                        {you && legal(you, b.action, ctx) ? (
                          <Button
                            key={b.action}
                            label={b.label}
                            hotkey={b.hotkey}
                            plain
                            onPress={() => void act($, { kind: 'act', action: b.action })}
                          />
                        ) : (
                          // Not allowed: drawn, but nothing to press.
                          <Text dimColor>{`${b.hotkey}: ${b.label}`}</Text>
                        )}
                      </Box>
                    ))}
                  </Box>
                </Box>
              ))
            )}
            {!g.winner && buttons.length > 0 && (
              <Button key="pass" label="pass" hotkey="p" plain onPress={() => void act($, { kind: 'act', action: 'pass' })} />
            )}
          </Box>
        )}
        {/* The log, right under the cards: the last lines only, bright. */}
        <Box flexDirection="column" marginTop={r ? 0 : 1}>
          {!r && !book && <Text dimColor>{HELP}</Text>}
          {logLines.map(l =>
            l.kind === 'chat' ? (
              <Text>
                <Text bold color="#7fd8ff">{l.who}</Text>: {l.text}
              </Text>
            ) : (
              <Text color={l.who === '⚔' ? '#ffe14a' : l.who === 'chaos' ? '#ffb347' : undefined} bold={l.who === '⚔'}>
                {l.who} {l.text}
              </Text>
            ),
          )}
        </Box>
        {r && Input && (
          <Input
            key="say"
            label="say "
            placeholder="message to the other player"
            submitLabel="send"
            value=""
            onSubmit={(value: string) => {
              const text = value.trim()
              if (text) void say($, text)
            }}
          />
        )}
      </Box>
    )
  })
}
