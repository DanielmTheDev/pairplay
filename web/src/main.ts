// The page: a lobby (name, host or join), then the duel. Pixels come from the
// same scene code the terminal pane draws; the link speaks the same protocol.

import type { Action, Conn } from '../../types'
import { CHAOS_INFO, MAX_MANA, chaosNow, legal } from '../../hooks/game'
import { publishUrl } from '../../hooks/protocol'
import { CHAOS_LOOK, RULE_CARDS, RULE_PAGES, type RuleLine } from '../../hooks/rules'
import { CARD_COLS, FRAME_MS, REMATCH_COLS, drawCards, drawRematch, drawRuleCards, drawStage, drawWheel, stageColumns } from '../../hooks/scene'
import { Link, timers, type Snapshot } from './link'
import { blit } from './pixels'
import { subscribe } from './stream'

const DEFAULT_RELAY = 'https://pairplay-relay.dadamuck.workers.dev'
// Served by the relay itself in production; `npm run dev` talks to the deployed one.
const RELAY = (import.meta.env.VITE_RELAY as string | undefined) || (import.meta.env.DEV ? DEFAULT_RELAY : location.origin)

const NAME_KEY = 'pairplay.name'
// The guest account: one per browser, what a sign-in will later attach to.
const GUEST_KEY = 'pairplay.guest'
// The seat: one per tab, so two tabs can play each other, and a reload keeps it.
const SEAT_KEY = 'pairplay.seat'
const SESSION_KEY = 'pairplay.session'

const STAGE_COLS = stageColumns(64)
const PER_ROW = 4
const CARDS: { action: Action; key: string }[] = [
  { action: 'fire', key: '1' },
  { action: 'water', key: '2' },
  { action: 'nature', key: '3' },
  { action: 'drain', key: 'd' },
  { action: 'charge', key: 'c' },
  { action: 'shield', key: 's' },
  { action: 'heal', key: 'h' },
  { action: 'avatar', key: 'a' },
]
const ROWS = [CARDS.slice(0, PER_ROW), CARDS.slice(PER_ROW)]

function stored(storage: Storage, key: string, make: () => string) {
  const v = storage.getItem(key) ?? make()
  storage.setItem(key, v)
  return v
}

stored(localStorage, GUEST_KEY, () => crypto.randomUUID())
const seatId = stored(sessionStorage, SEAT_KEY, () => crypto.randomUUID())

let link: Link | undefined
let flash = ''
let rulesPage: number | null = null
let hover: { row: number; i: number } | null = null
let dirty = true

const app = document.getElementById('app')!

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const pct = (cols: number) => `${(100 * cols) / STAGE_COLS}%`

function makeLink(name: string) {
  return new Link({
    id: seatId,
    name,
    clock: {
      now: () => Date.now(),
      after: (ms, fn) => {
        const t = setTimeout(fn, ms)
        return () => clearTimeout(t)
      },
      every: (ms, fn) => {
        const t = setInterval(fn, ms)
        return () => clearInterval(t)
      },
    },
    publish: async (code, body) => {
      const res = await fetch(publishUrl(RELAY, code), { method: 'POST', body })
      return { ok: res.ok, status: res.status }
    },
    subscribe: (code, since, onLine, onConn: (c: Conn) => void) => subscribe({ relay: RELAY, code, since, onLine, onConn }),
    random: n => crypto.getRandomValues(new Uint8Array(n)),
    onChange: () => {
      dirty = true
      const snap = link?.snapshot()
      if (snap) sessionStorage.setItem(SESSION_KEY, JSON.stringify(snap))
      else sessionStorage.removeItem(SESSION_KEY)
    },
    notify: text => {
      if (!document.hidden) return
      document.title = `⚔ ${text}`
      if ('Notification' in window && Notification.permission === 'granted') new Notification('pairplay', { body: text })
    },
  })
}

function askToNotify() {
  if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
}

function setHash(code: string | null) {
  history.replaceState(null, '', code ? `#${code}` : location.pathname)
}

// ─── lobby ──────────────────────────────────────────────────────────────────

function lobby() {
  const code = decodeURIComponent(location.hash.slice(1))
  app.innerHTML = `
    <h1>⚔ pairplay <span class="dim">· mana duel</span></h1>
    <p class="dim">Two wizards, one room code. Play a friend in the browser, or one in Claude Code (<code>/coop</code>).</p>
    <div class="lobby">
      <label class="card">Your name
        <input id="name" maxlength="24" placeholder="wizard" value="${esc(localStorage.getItem(NAME_KEY) ?? '')}" />
      </label>
      <div class="card">
        <button id="host">Host a room</button>
        <form id="join" class="row">
          <input id="code" placeholder="room code, e.g. ABCD-EFGH" value="${esc(code)}" />
          <button>Join</button>
        </form>
        <div id="err" class="dim"></div>
      </div>
    </div>`
  const nameEl = document.getElementById('name') as HTMLInputElement
  const err = document.getElementById('err')!
  const named = () => {
    const name = nameEl.value.trim().slice(0, 24) || 'wizard'
    localStorage.setItem(NAME_KEY, name)
    askToNotify()
    return makeLink(name)
  }
  document.getElementById('host')!.onclick = () => {
    link = named()
    setHash(link.host())
    room()
  }
  document.getElementById('join')!.onsubmit = e => {
    e.preventDefault()
    const l = named()
    const joined = l.join((document.getElementById('code') as HTMLInputElement).value)
    if (!joined) return void (err.textContent = 'That is not a room code (XXXX-XXXX).')
    link = l
    setHash(joined)
    room()
  }
  ;(code ? document.getElementById('code') : nameEl)?.focus()
}

// ─── room ───────────────────────────────────────────────────────────────────

function room() {
  rulesPage = null
  app.innerHTML = `
    <div class="row spread">
      <h1 id="title"></h1>
      <div class="row"><button id="rules">📖 rules <span class="dim">b</span></button><button id="leave">leave</button></div>
    </div>
    <div id="invite" class="invite dim"></div>
    <div id="peers" class="dim"></div>
    <div id="round"></div>
    <canvas id="stage"></canvas>
    <div id="banner"></div>
    <div id="players" class="players"></div>
    <div id="play"></div>
    <div id="book"></div>
    <div id="flash" class="dim"></div>
    <div id="log" class="log"></div>
    <form id="say" class="row" style="margin-top:8px"><input id="msg" maxlength="500" placeholder="message to the other player" /><button>send</button></form>`
  document.getElementById('leave')!.onclick = () => {
    link?.leave()
    link = undefined
    sessionStorage.removeItem(SESSION_KEY)
    setHash(null)
    lobby()
  }
  document.getElementById('rules')!.onclick = toggleRules
  document.getElementById('say')!.onsubmit = e => {
    e.preventDefault()
    const msg = document.getElementById('msg') as HTMLInputElement
    const text = msg.value.trim()
    if (text) void link?.say(text)
    msg.value = ''
  }
  dirty = true
}

function toggleRules() {
  rulesPage = rulesPage === null ? 0 : null
  dirty = true
}

async function cast(action: Action | 'rematch') {
  if (!link) return
  flash = await link.act(action === 'rematch' ? { kind: 'rematch' } : { kind: 'act', action })
  dirty = true
}

/** Sets innerHTML only when it changed: keeps hover, selection and scroll alive. */
const shown = new Map<HTMLElement, string>()
function set(id: string, html: string) {
  const el = document.getElementById(id)
  if (!el || shown.get(el) === html) return
  shown.set(el, html)
  el.innerHTML = html
}

function spans(l: RuleLine) {
  return `<p>${l
    .map(s => {
      const style = [s.color ? `color:${s.color}` : '', s.bold ? 'font-weight:bold' : '', s.dim ? 'opacity:.7' : ''].filter(Boolean).join(';')
      return style ? `<span style="${style}">${esc(s.text)}</span>` : esc(s.text)
    })
    .join('')}</p>`
}

/** Everything but the canvases, rebuilt when something changed. */
function renderText(playing: boolean) {
  const l = link!
  const r = l.room!
  const g = l.duel
  const role = l.spectating ? 'watching' : r.role
  set('title', `Room ${esc(r.code)} <span class="dim">· ${l.conn} · ${role} · you are ${esc(l.name)}</span>`)
  const url = `${location.origin}${location.pathname}#${r.code}`
  const term = RELAY === DEFAULT_RELAY ? `/coop join ${r.code}` : `/coop join ${r.code} ${RELAY}`
  set('invite', `invite: <code>${esc(url)}</code> <button id="copy">copy</button> · terminal: <code>${esc(term)}</code>`)
  const copy = document.getElementById('copy')
  if (copy) copy.onclick = () => void navigator.clipboard.writeText(url).then(() => (copy.textContent = 'copied'))
  const live = l.livePeers()
  set('peers', live.length ? `with: ${live.map(([, p]) => esc(p.name)).join(', ')}` : 'waiting for the other player…')
  set('round', `<b>${playing ? `round ${g.round - 1}…` : g.winner ? `${esc(l.nameOf(g.winner))} wins!` : `round ${g.round}`}</b>`)
  const event = chaosNow(g, playing)
  set(
    'banner',
    event
      ? `<div class="banner" style="border-color:${CHAOS_LOOK[event].color}"><b style="color:${CHAOS_LOOK[event].color}">${CHAOS_LOOK[event].icon} ${esc(CHAOS_INFO[event].name)}</b><br>${esc(CHAOS_INFO[event].effect)}</div>`
      : '',
  )
  const ids = Object.keys(g.players)
  set(
    'players',
    Object.entries(g.players)
      .map(([id, p]) => {
        const color = id === ids[0] ? 'var(--host)' : 'var(--guest)'
        const state = playing || g.winner ? '' : p.picked ? '✦ ' : '… '
        const mana = '◆'.repeat(Math.max(0, p.mana)) + '◇'.repeat(Math.max(0, MAX_MANA - p.mana))
        const t = timers(p).map(x => ` · ${x}`).join('')
        return `<div><b style="color:${color}">${esc(id === l.me ? `${p.name} (you)` : p.name)}</b> <span class="dim">${state}</span><span class="mana">${mana}</span><span class="timers">${esc(t)}</span></div>`
      })
      .join(''),
  )
  // The cards, or the rematch, or the rulebook in their place.
  const book = rulesPage === null ? null : (RULE_PAGES[rulesPage] ?? RULE_PAGES[0]!)
  const you = g.players[l.me]
  if (book) {
    set('play', '')
    const tabs = RULE_PAGES.map((p, i) => `<button data-page="${i}" class="${p === book ? 'on' : ''}">${i + 1} ${esc(p.title)}</button>`).join('')
    const art =
      book.art === 'cards'
        ? [0, 1].map(i => `<canvas class="rulecards" data-row="${i}" style="width:${pct(PER_ROW * CARD_COLS)}"></canvas>`).join('')
        : book.art === 'wheel'
          ? `<canvas id="wheel" style="width:${pct(23)}"></canvas>`
          : ''
    set('book', `<div class="rules"><div class="row tabs">${tabs}</div>${art}${book.lines.map(spans).join('')}</div>`)
    document.querySelectorAll<HTMLButtonElement>('#book [data-page]').forEach(b => (b.onclick = () => ((rulesPage = Number(b.dataset.page)), (dirty = true))))
    const wheel = document.getElementById('wheel') as HTMLCanvasElement | null
    if (wheel) blit(wheel, drawWheel(), 23)
  } else if (l.spectating) {
    set('book', '')
    const names = Object.values(g.players).map(p => esc(p.name)).join(' vs ')
    set('play', `<p class="dim">Room full: you are watching ${names}. Same browser as a player? Each tab is its own seat: go back to that tab, or host a new room.</p>`)
  } else {
    set('book', '')
    if (g.winner !== undefined) {
      set('play', `<canvas id="rematch" class="cards" style="width:${pct(REMATCH_COLS)}"></canvas><button id="again">⚔ rematch <span class="dim">r</span></button>`)
      const again = () => void cast('rematch')
      document.getElementById('again')!.onclick = again
      document.getElementById('rematch')!.onclick = again
    } else {
      const keys = (row: typeof CARDS) =>
        `<div class="keys" style="width:${pct(row.length * CARD_COLS)}">${row
          .map(c => `<span style="width:${100 / row.length}%;${you && legal(you, c.action, { duel: g }) ? 'color:var(--text)' : ''}">${c.key} ${c.action}</span>`)
          .join('')}</div>`
      set(
        'play',
        ROWS.map((row, i) => `<canvas class="cards" data-row="${i}" style="width:${pct(row.length * CARD_COLS)}"></canvas>${keys(row)}`).join('') +
          `<button id="pass" style="margin-top:6px">pass <span class="dim">p</span></button>`,
      )
      document.getElementById('pass')!.onclick = () => void cast('pass')
      document.querySelectorAll<HTMLCanvasElement>('#play canvas.cards').forEach(c => {
        const row = Number(c.dataset.row)
        const at = (e: MouseEvent) => Math.floor(((e.offsetX / c.clientWidth) * c.width) / CARD_COLS)
        c.onmousemove = e => (hover = { row, i: at(e) })
        c.onmouseleave = () => (hover = null)
        c.onclick = e => {
          const card = ROWS[row]?.[at(e)]
          if (card) void cast(card.action)
        }
      })
    }
  }
  set('flash', esc(flash))
  set(
    'log',
    l.log
      .slice(-30)
      .map(x =>
        x.kind === 'chat'
          ? `<div class="chat"><b>${esc(x.who)}</b>: ${esc(x.text)}</div>`
          : `<div class="${x.who === '⚔' ? 'round' : x.who === 'chaos' ? 'chaos' : ''}">${esc(x.who)} ${esc(x.text)}</div>`,
      )
      .join(''),
  )
  const log = document.getElementById('log')
  if (log) log.scrollTop = log.scrollHeight
}

let wasPlaying = false
function frame() {
  if (!link?.room) return
  const now = Date.now()
  const { view, playing } = link.frame(now)
  if (playing !== wasPlaying) dirty = true
  wasPlaying = playing
  if (dirty) {
    dirty = false
    renderText(playing)
  }
  const g = link.duel
  const stage = document.getElementById('stage') as HTMLCanvasElement | null
  if (stage) blit(stage, drawStage(g, STAGE_COLS, view), STAGE_COLS)
  const you = g.players[link.me]
  document.querySelectorAll<HTMLCanvasElement>('#play canvas.cards[data-row]').forEach(c => {
    const row = Number(c.dataset.row)
    const actions = ROWS[row]!.map(x => x.action)
    blit(c, drawCards(actions, you, now, { duel: g }, hover?.row === row ? hover.i : -1), actions.length * CARD_COLS)
  })
  document.querySelectorAll<HTMLCanvasElement>('#book canvas.rulecards').forEach(c => {
    const row = RULE_CARDS.slice(Number(c.dataset.row) * PER_ROW, (Number(c.dataset.row) + 1) * PER_ROW)
    blit(c, drawRuleCards(row, now), row.length * CARD_COLS)
  })
  const rematch = document.getElementById('rematch') as HTMLCanvasElement | null
  if (rematch) blit(rematch, drawRematch(now, false), REMATCH_COLS)
}

// ─── keys, start ───────────────────────────────────────────────────────────

document.addEventListener('keydown', e => {
  if (!link?.room || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).tagName === 'INPUT') return
  const k = e.key.toLowerCase()
  if (k === 'b') return toggleRules()
  if (rulesPage !== null && /^[1-9]$/.test(k) && RULE_PAGES[Number(k) - 1]) return void ((rulesPage = Number(k) - 1), (dirty = true))
  if (k === 'r' && link.duel.winner !== undefined) return void cast('rematch')
  if (k === 'p') return void cast('pass')
  const card = CARDS.find(c => c.key === k)
  if (card && rulesPage === null) void cast(card.action)
})

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) document.title = 'pairplay · mana duel'
})

setInterval(frame, FRAME_MS)

const saved = sessionStorage.getItem(SESSION_KEY)
const name = localStorage.getItem(NAME_KEY)
const hashCode = decodeURIComponent(location.hash.slice(1))
if (saved && name) {
  // A reload: back into the room, the host with the duel it referees.
  link = makeLink(name)
  link.restore(JSON.parse(saved) as Snapshot)
  room()
} else if (hashCode && name) {
  // An invite link, and we know this player already.
  const l = makeLink(name)
  const joined = l.join(hashCode)
  if (joined) {
    link = l
    setHash(joined)
    room()
  } else lobby()
} else lobby()
