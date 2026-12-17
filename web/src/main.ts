// The page: a lobby (name, host or join), then the duel. Pixels come from the
// same scene code the terminal pane draws; the link speaks the same protocol.

import type { Action, Conn, Look } from '../../types'
import { CHAOS_INFO, chaosNow, isLook, legal, type Intent } from '../../hooks/game'
import { normalizeRoomCode, publishUrl } from '../../hooks/protocol'
import { CHAOS_LOOK, RULE_BOOK, type BookItem } from '../../hooks/rules'
import {
  CARD_COLS,
  COATS,
  FIGURES,
  FRAME_MS,
  GROUND_Y,
  HEADS,
  PORTRAIT_W,
  REMATCH_COLS,
  SPRITE_TOP,
  STAGE_PX_H,
  drawCards,
  cardsDuel,
  drawPortrait,
  drawRematch,
  drawRuleCards,
  drawStage,
  drawWheel,
  CHAOS_MS,
  WHEEL_COLS,
  lookColor,
  stageColumns,
} from '../../hooks/scene'
import { EMOTES, EMOTE_INFO, EMOTE_MS, type Emote } from '../../hooks/emotes'
import { CARD_KEYS, EMOTE_KEY, LEAVE_KEY, WIZARD_KEY, shortcut } from './keys'
import { cooldownChips } from './chips'
import { Link, refused, type Snapshot } from './link'
import { SEAT_HOLD_MS, claimSeat, heldBy, holdSeat, releaseSeat } from './seats'
import { entryHtml, esc } from './log'
import { TOUR_STEPS, noteVisit, tourDone, tourDue, type TourStep } from './tour'
import { blit } from './pixels'
import { connect } from './ws'
import { swatchHex } from './swatch'
import { splitName } from './names'
import { TITLE_COLS, drawTitle } from './title'
import { shareInvite } from './share'

const DEFAULT_RELAY = 'https://wizard-duel.dadamuck.workers.dev'
// Served by the relay itself in production; `npm run dev` talks to the deployed one.
const RELAY = (import.meta.env.VITE_RELAY as string | undefined) || (import.meta.env.DEV ? DEFAULT_RELAY : location.origin)

const NAME_KEY = 'wizard-duel.name'
// The guest account: one per browser, what a sign-in will later attach to.
const GUEST_KEY = 'wizard-duel.guest'
// The seat: one per tab, so two tabs can play each other, and a reload keeps it.
const SEAT_KEY = 'wizard-duel.seat'
const SESSION_KEY = 'wizard-duel.session'
// The wizard picked here: kept for every room this browser joins.
const LOOK_KEY = 'wizard-duel.look'

const STAGE_COLS = stageColumns(64)
/** The pixel title, its pixels as big as the stage's: as wide, in columns, against the stage's width. */
const TITLE_HTML = `<h1 class="title"><canvas class="title-px" aria-hidden="true" style="width:${((100 * TITLE_COLS) / STAGE_COLS).toFixed(2)}%"></canvas><span class="sr">Wizard Duel</span></h1>`
const PER_ROW = 4
/** The wizards stand this far in from the edges, this wide (scene.ts). */
const WIZARD_IN = 2
const WIZARD_W = 11
/** Narrower than this, the eight cards break into two rows of four. */
const ONE_ROW_MIN = 560
/** Each card's slot when two rows of four fill the stage's width: wider cards, same height. */
const WIDE_COLS = STAGE_COLS / PER_ROW
const CARDS = CARD_KEYS

/** The cards as the page is wide now: one row of eight, or two of four; both as wide as the stage. */
function cardLayout() {
  // The cards' own column: beside the stage on a phone held sideways.
  const width = (document.getElementById('play') ?? document.getElementById('app'))?.clientWidth ?? 0
  return width >= ONE_ROW_MIN
    ? { rows: [CARDS], cols: CARD_COLS }
    : { rows: [CARDS.slice(0, PER_ROW), CARDS.slice(PER_ROW)], cols: WIDE_COLS }
}
let layout = cardLayout()

function stored(storage: Storage, key: string, make: () => string) {
  const v = storage.getItem(key) ?? make()
  storage.setItem(key, v)
  return v
}

// A browser seen for the first time gets the tour, once (tour.ts).
noteVisit(localStorage, localStorage.getItem(GUEST_KEY) === null)
stored(localStorage, GUEST_KEY, () => crypto.randomUUID())
let seatId = stored(sessionStorage, SEAT_KEY, () => crypto.randomUUID())

/**
 * The seat to take in room `raw`: the one this browser held there if no open tab holds it
 * (a closed or dropped tab coming back), else this tab's own. A duplicated tab carries
 * its twin's id: it gets a new one.
 */
function seatFor(raw: string) {
  const code = normalizeRoomCode(raw)
  if (!code) return
  const now = Date.now()
  const live = heldBy(localStorage, code, now)
  seatId = claimSeat(localStorage, code, () => (live === seatId ? crypto.randomUUID() : seatId), now)
  sessionStorage.setItem(SEAT_KEY, seatId)
}

/** Keeps this tab's claim on its seat fresh while it is in a room. */
function holdMine() {
  if (link?.room) holdSeat(localStorage, link.room.code, link.me, Date.now())
}
setInterval(holdMine, SEAT_HOLD_MS)
addEventListener('pagehide', () => {
  if (link?.room) releaseSeat(localStorage, link.room.code, link.me)
})

let link: Link | undefined
let rulesPage: number | null = null
let hover: { row: number; i: number } | null = null
let rematchLit = false
let dirty = true
let picking = false
/** The emote menu is open. */
let emoting = false

function savedLook(): Look | undefined {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LOOK_KEY) ?? 'null')
    return isLook(raw) ? raw : undefined
  } catch {
    return undefined
  }
}

const app = document.getElementById('app')!

const pct = (cols: number) => `${(100 * cols) / STAGE_COLS}%`

function makeLink(name: string) {
  const l = newLink(name)
  const look = savedLook()
  if (look) l.setLook(look)
  return l
}

function newLink(name: string) {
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
    subscribe: (code, since, onLine, onConn: (c: Conn) => void) => connect({ relay: RELAY, code, since, onLine, onConn }),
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
      if ('Notification' in window && Notification.permission === 'granted') new Notification('wizard duel', { body: text })
    },
  })
}

function askToNotify() {
  if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
}

const inviteUrl = (code: string) => `${location.origin}${location.pathname}#${code}`

let toastTimer: ReturnType<typeof setTimeout> | undefined
function toast(text: string) {
  let el = document.getElementById('toast')
  if (!el) {
    el = document.createElement('div')
    el.id = 'toast'
    el.className = 'toast'
    el.setAttribute('role', 'status')
    document.body.append(el)
  }
  el.textContent = text
  el.classList.add('on')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('on'), 3500)
}

/** A phone: no keyboard to hint at, a share sheet to send the invite with. */
const TOUCH = matchMedia('(hover: none) and (pointer: coarse)').matches
const CAN_SHARE = TOUCH && typeof navigator.share === 'function'

async function sendInvite(code: string) {
  if (!CAN_SHARE) return copyInvite(code)
  const done = await shareInvite(navigator, inviteUrl(code))
  if (done === 'copied') toast('📋 Invite link copied: send it to the other player')
  else if (done === 'failed') toast(`Copy this link: ${inviteUrl(code)}`)
}

async function copyInvite(code: string) {
  try {
    await navigator.clipboard.writeText(inviteUrl(code))
    toast('📋 Invite link copied: send it to the other player')
    return true
  } catch {
    toast(`Copy this link: ${inviteUrl(code)}`)
    return false
  }
}

function setHash(code: string | null) {
  history.replaceState(null, '', code ? `#${code}` : location.pathname)
}

// ─── lobby ──────────────────────────────────────────────────────────────────

function lobby() {
  document.body.classList.remove('log-open')
  const code = decodeURIComponent(location.hash.slice(1))
  app.innerHTML = `
    ${TITLE_HTML}
    <p class="dim">Two wizards, one room code: host, send the link, duel.</p>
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
    const code = link.host()
    setHash(code)
    room()
    void copyInvite(code)
  }
  document.getElementById('join')!.onsubmit = e => {
    e.preventDefault()
    const raw = (document.getElementById('code') as HTMLInputElement).value
    seatFor(raw)
    const l = named()
    const joined = l.join(raw)
    if (!joined) return void (err.textContent = 'That is not a room code (XXXX-XXXX).')
    link = l
    setHash(joined)
    room()
  }
  // A phone would throw its keyboard over the page.
  if (!TOUCH) (code ? document.getElementById('code') : nameEl)?.focus()
}

// ─── room ───────────────────────────────────────────────────────────────────

function room() {
  rulesPage = null
  hover = null
  holdMine()
  app.innerHTML = `
    ${TITLE_HTML}
    <div class="row spread">
      <div class="row" id="hdr"><button id="invite" title="invite the other player" aria-label="invite">🔗<span class="lbl"> invite</span></button><span class="emote-wrap"><button id="emote" title="emotes" aria-label="emotes">😀<span class="lbl"> emote</span> <span class="dim kbd">${EMOTE_KEY}</span></button><div id="emotes" class="emotes" hidden>${EMOTES.map(
        (e, i) => `<button data-emote="${e}" title="${esc(EMOTE_INFO[e].label)}"><span class="key kbd">${(i + 1) % 10}</span><span class="big">${EMOTE_INFO[e].emoji}</span><span class="label">${esc(EMOTE_INFO[e].label)}</span></button>`,
      ).join('')}</div></span><button id="wizard" title="choose your wizard" aria-label="choose your wizard">🧙<span class="lbl"> wizard</span> <span class="dim kbd">${WIZARD_KEY}</span></button><button id="rules" title="rules" aria-label="rules">📖<span class="lbl"> rules</span> <span class="dim kbd">b</span></button><button id="restart" title="restart" aria-label="restart">↻<span class="lbl"> restart</span> <span class="dim kbd">n</span></button><button id="logbtn" class="phone-only" title="log" aria-label="log">📜</button><button id="leave" title="leave" aria-label="leave">🚪<span class="lbl"> leave</span> <span class="dim kbd">${LEAVE_KEY}</span></button></div>
    </div>
    <div class="duel">
    <div class="arena">
    <canvas id="stage"></canvas>
    <div id="players" class="players"></div>
    <div id="banner"></div>
    </div>
    <div class="side">
    <div id="ask"></div>
    <div id="play"></div>
    <div id="book"></div>
    <div id="logbox" class="logbox" role="dialog" aria-label="log"><div class="logbox-head"><b>📜 log</b><button id="log-close" aria-label="close the log">✕</button></div><div id="log" class="log"></div></div>
    </div>
    </div>
    <div id="picker" class="overlay" hidden></div>
    <div id="tour"></div>`
  picking = false
  emoting = false
  touring = null
  document.getElementById('wizard')!.onclick = () => {
    if (link?.duel.players[link.me]) openPicker()
    else toast('only the two wizards choose a look')
    dirty = true
  }
  document.getElementById('logbtn')!.onclick = () => toggleLog(true)
  document.getElementById('log-close')!.onclick = () => toggleLog(false)
  document.getElementById('invite')!.onclick = () => link?.room && void sendInvite(link.room.code)
  document.getElementById('emote')!.onclick = e => {
    e.stopPropagation()
    toggleEmotes()
  }
  document.querySelectorAll<HTMLButtonElement>('#emotes [data-emote]').forEach(b => (b.onclick = () => void sendEmote(b.dataset.emote as Emote)))
  document.getElementById('restart')!.onclick = () => void ask({ kind: 'restart' })
  const stage = document.getElementById('stage') as HTMLCanvasElement
  stage.onclick = e => {
    if (onMyWizard(stage, e)) openPicker()
  }
  stage.onpointermove = e => (stage.style.cursor = onMyWizard(stage, e) ? 'pointer' : '')
  document.getElementById('leave')!.onclick = leave
  document.getElementById('rules')!.onclick = toggleRules
  layout = cardLayout()
  dirty = true
  // First time in a room, in this browser: the tour, once the page has drawn.
  if (tourDue(localStorage)) setTimeout(() => link?.room && !link.spectating && startTour(), 400)
}

// ─── the first-time tour ────────────────────────────────────────────────────

/** The step on screen, and when its sample chaos started; null: no tour. */
let touring: { step: number; t0: number } | null = null
let tourShown = ''

function startTour() {
  closePicker()
  rulesPage = null
  touring = { step: 0, t0: Date.now() }
  tourShown = ''
  dirty = true
}

function endTour() {
  touring = null
  tourDone(localStorage)
  const el = document.getElementById('tour')
  if (el) el.innerHTML = ''
  dirty = true
}

function goTour(step: number) {
  if (!touring) return
  if (step >= TOUR_STEPS.length) return endTour()
  touring = { step: Math.max(0, step), t0: Date.now() }
  dirty = true
}

type Box = { x: number; y: number; w: number; h: number }
const boxOf = (el: Element | null): Box | null => {
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}
const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

/** Where a step points, on screen now. */
function tourTarget(step: TourStep): Box | null {
  const stage = boxOf(document.getElementById('stage'))
  const t = step.target
  if (t.kind === 'stage' || !stage) return stage
  if (t.kind === 'header') return boxOf(document.getElementById('hdr'))
  if (t.kind === 'emote') {
    const button = boxOf(document.getElementById('emote'))
    return button ? union(stage, button) : stage
  }
  if (t.kind === 'chaos') {
    const banner = boxOf(document.getElementById('banner'))
    return banner && banner.h > 0 ? union(stage, banner) : stage
  }
  if (t.kind === 'me') {
    const k = stage.w / STAGE_COLS
    const left = Object.keys(link?.duel.players ?? {})[0] === link?.me
    const x0 = left ? WIZARD_IN : STAGE_COLS - WIZARD_IN - WIZARD_W
    return { x: stage.x + (x0 - 1) * k, y: stage.y, w: (WIZARD_W + 2) * k, h: (GROUND_Y + 2) * k }
  }
  // Cards: the whole hand, or the named ones with their key labels.
  const canvases = [...document.querySelectorAll<HTMLCanvasElement>('#play canvas.cards[data-row]')]
  if (!canvases.length) return stage
  if (!t.actions) return canvases.map(c => boxOf(c.nextElementSibling ?? c)!).reduce((a, b) => union(a, b), boxOf(canvases[0]!)!)
  let box: Box | null = null
  layout.rows.forEach((row, r) =>
    row.forEach((card, i) => {
      if (!t.actions!.includes(card.action)) return
      const c = canvases[r]
      const cb = boxOf(c ?? null)
      const keys = boxOf(c?.nextElementSibling ?? null)
      if (!cb) return
      const k = cb.w / (row.length * layout.cols)
      const one = { x: cb.x + i * layout.cols * k, y: cb.y, w: (layout.cols - 1) * k, h: cb.h + (keys?.h ?? 0) }
      box = box ? union(box, one) : one
    }),
  )
  return box ?? stage
}

/** Draws the spotlight and the dialog, and keeps them on their target as the page moves. */
function renderTour() {
  const el = document.getElementById('tour')
  if (!el || !touring) return
  const i = touring.step
  const step = TOUR_STEPS[i]!
  const last = i === TOUR_STEPS.length - 1
  const key = `${i}`
  if (tourShown !== key) {
    tourShown = key
    el.innerHTML = `
      <div class="spot" id="tour-spot"></div>
      <div class="tip" id="tour-tip" role="dialog" aria-modal="true" aria-labelledby="tour-h" aria-live="polite">
        <div class="step">${i + 1} of ${TOUR_STEPS.length}</div>
        <h2 id="tour-h">${esc(step.title)}</h2>
        <p>${esc(step.text)}</p>
        ${step.wheel ? `<canvas id="tour-wheel" class="tour-wheel"></canvas>` : ''}
        <div class="foot">
          <span class="dots">${TOUR_STEPS.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('')}</span>
          <span class="btns">${last ? '' : '<button id="tour-skip">skip</button>'}${i ? '<button id="tour-back">back</button>' : ''}<button id="tour-next">${last ? 'to the duel!' : 'next'}</button></span>
        </div>
      </div>`
    const wheel = document.getElementById('tour-wheel') as HTMLCanvasElement | null
    if (wheel) blit(wheel, drawWheel(), WHEEL_COLS)
    document.getElementById('tour-next')!.onclick = () => goTour(i + 1)
    const skip = document.getElementById('tour-skip')
    if (skip) skip.onclick = endTour
    const back = document.getElementById('tour-back')
    if (back) back.onclick = () => goTour(i - 1)
    document.getElementById('tour-next')!.focus()
  }
  const target = tourTarget(step)
  const spot = document.getElementById('tour-spot')!
  const tip = document.getElementById('tour-tip')!
  if (!target) return
  const p = 4
  Object.assign(spot.style, { left: `${target.x - p}px`, top: `${target.y - p}px`, width: `${target.w + 2 * p}px`, height: `${target.h + 2 * p}px` })
  // Under the target if it fits, else over it; inside the window either way.
  const vw = innerWidth, vh = innerHeight, tw = tip.offsetWidth, th = tip.offsetHeight
  let top = target.y + target.h + p + 12
  if (top + th > vh - 8) top = target.y - p - 12 - th
  top = Math.max(8, Math.min(vh - th - 8, top))
  const left = Math.max(12, Math.min(vw - tw - 12, target.x + target.w / 2 - tw / 2))
  tip.style.top = `${top}px`
  tip.style.left = `${left}px`
}

function leave() {
  if (link?.inDuel && !confirm('Leave the duel? It is not over yet.')) return
  // The seat stays this browser's: coming back to the room takes it again.
  if (link?.room) releaseSeat(localStorage, link.room.code, link.me)
  link?.leave()
  link = undefined
  sessionStorage.removeItem(SESSION_KEY)
  setHash(null)
  lobby()
}

/** On a phone the log hides behind a button and opens over the whole page. */
function toggleLog(open: boolean) {
  document.body.classList.toggle('log-open', open)
  const log = document.getElementById('log')
  if (open && log) log.scrollTop = log.scrollHeight
}

function toggleEmotes(open = !emoting) {
  emoting = open
  const menu = document.getElementById('emotes')
  if (menu) menu.hidden = !open
}

async function sendEmote(e: Emote) {
  toggleEmotes(false)
  if (!link) return
  if (!(await link.emote(e))) toast('only the two wizards emote')
  dirty = true
}

// A click anywhere else closes the emote menu.
document.addEventListener('click', e => {
  if (emoting && !(e.target as HTMLElement).closest('.emote-wrap')) toggleEmotes(false)
})

function toggleRules() {
  rulesPage = rulesPage === null ? 0 : null
  dirty = true
}

async function cast(action: Action | 'rematch') {
  return ask(action === 'rematch' ? { kind: 'rematch' } : { kind: 'act', action })
}

async function ask(intent: Intent) {
  if (!link) return
  // No line for a cast that went through: the card shows it. A refusal pops up briefly.
  const answer = await link.act(intent)
  if (refused(answer)) toast(answer)
  dirty = true
}

// ─── the wizard picker ──────────────────────────────────────────────────────

/** Whether the pointer is on this player's own wizard, on the stage. */
function onMyWizard(stage: HTMLCanvasElement, e: MouseEvent) {
  const l = link
  if (!l?.room || l.spectating || !l.duel.players[l.me]) return false
  const x = (e.offsetX / stage.clientWidth) * STAGE_COLS
  const y = (e.offsetY / stage.clientHeight) * STAGE_PX_H
  const left = Object.keys(l.duel.players)[0] === l.me
  const x0 = left ? WIZARD_IN : STAGE_COLS - WIZARD_IN - WIZARD_W
  return x >= x0 && x < x0 + WIZARD_W && y >= SPRITE_TOP - 4 && y <= GROUND_Y
}

function myLook(): Look {
  const l = link!
  const left = Object.keys(l.duel.players)[0] === l.me
  return l.duel.players[l.me]?.look ?? savedLook() ?? { figure: 0, coat: left ? 0 : 1, head: left ? 0 : 1 }
}

function pickLook(look: Look) {
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(look))
  } catch {
    // Private window: the pick still goes to the room.
  }
  link?.setLook(look)
  renderPicker(look)
  dirty = true
}

function openPicker() {
  picking = true
  renderPicker(myLook())
  document.getElementById('picker')!.hidden = false
  ;(document.getElementById('pick-done') as HTMLButtonElement | null)?.focus()
}

function closePicker() {
  picking = false
  const el = document.getElementById('picker')
  if (el) el.hidden = true
}

function renderPicker(look: Look) {
  const el = document.getElementById('picker')
  if (!el) return
  const circles = (list: number[], key: 'coat' | 'head') =>
    list
      .map((c, i) => `<button class="swatch${i === look[key] ? ' on' : ''}" data-${key}="${i}" aria-pressed="${i === look[key]}" aria-label="${key} color ${i + 1}" style="background:${swatchHex(key, c)}"></button>`)
      .join('')
  el.innerHTML = `
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="pick-title">
      <div class="row spread"><h2 id="pick-title">Choose your wizard</h2><button id="pick-done">done <span class="dim kbd">esc</span></button></div>
      <div class="picker">
        <canvas id="pick-big" class="portrait big"></canvas>
        <div class="picks">
          <div class="figures">${FIGURES.map((f, i) => `<button class="figure${i === look.figure ? ' on' : ''}" data-figure="${i}" aria-pressed="${i === look.figure}" aria-label="${f.name}"><canvas class="portrait" data-portrait="${i}"></canvas></button>`).join('')}</div>
          <div class="label">coat</div>
          <div class="swatches">${circles(COATS, 'coat')}</div>
          <div class="label">head</div>
          <div class="swatches">${circles(HEADS, 'head')}</div>
        </div>
      </div>
    </div>`
  blit(document.getElementById('pick-big') as HTMLCanvasElement, drawPortrait(look), PORTRAIT_W)
  el.querySelectorAll<HTMLCanvasElement>('[data-portrait]').forEach(c => blit(c, drawPortrait({ ...look, figure: Number(c.dataset.portrait) }), PORTRAIT_W))
  el.querySelectorAll<HTMLButtonElement>('[data-figure]').forEach(b => (b.onclick = () => pickLook({ ...look, figure: Number(b.dataset.figure) })))
  el.querySelectorAll<HTMLButtonElement>('[data-coat]').forEach(b => (b.onclick = () => pickLook({ ...look, coat: Number(b.dataset.coat) })))
  el.querySelectorAll<HTMLButtonElement>('[data-head]').forEach(b => (b.onclick = () => pickLook({ ...look, head: Number(b.dataset.head) })))
  document.getElementById('pick-done')!.onclick = closePicker
  el.onclick = e => {
    if (e.target === el) closePicker()
  }
}

/** Sets innerHTML only when it changed: keeps hover, selection and scroll alive. */
const shown = new Map<HTMLElement, string>()
function set(id: string, html: string) {
  const el = document.getElementById(id)
  if (!el || shown.get(el) === html) return
  shown.set(el, html)
  el.innerHTML = html
}

/** A tile's chips: what it costs, how long it rests; the same chips as under the stage. */
function bookChips(i: BookItem) {
  const chip = (cls: string, color: string, icon: string, text: string, title: string) =>
    `<span class="chip ${cls}" style="--c:${color}" title="${esc(title)}"><i>${icon}</i>${text}</span>`
  return [
    i.cost === undefined ? '' : i.cost ? chip('cost', 'var(--mana)', '', '◆'.repeat(i.cost), `costs ${i.cost} mana`) : chip('cost', 'var(--dim)', '', 'free', 'costs nothing'),
    i.cooldown ? chip('cd', '#ff6b6b', '⏳', String(i.cooldown), `${i.cooldown}-round cooldown`) : '',
  ].join('')
}

/**
 * The rulebook in place of the cards: tabs, then every page stacked in one spot, only the chosen one shown.
 * Built once: a tab only switches which page shows, so the box never rebuilds, flickers or changes height.
 */
function bookHtml() {
  const tabs = RULE_BOOK.map(
    (p, i) => `<button role="tab" data-page="${i}" aria-selected="false"><span class="ico">${p.icon}</span><span class="tab-name">${esc(p.title)}</span><span class="dim kbd">${i + 1}</span></button>`,
  ).join('')
  const tile = (i: BookItem) => `
    <div class="tile" style="--c:${i.color}">
      ${i.card ? `<canvas class="tile-card" data-card="${i.card}"></canvas>` : `<span class="tile-icon">${i.icon ?? ''}</span>`}
      <div class="tile-body"><div class="tile-head"><b>${esc(i.name)}</b><span class="chips">${bookChips(i)}</span></div><p>${esc(i.text)}</p></div>
    </div>`
  return `<div class="book">
    <div class="book-top"><div class="book-tabs" role="tablist">${tabs}</div><button id="book-close" class="book-close" title="close the rulebook" aria-label="close the rulebook">✕</button></div>
    <div class="book-pages">${RULE_BOOK.map(
      (page, n) => `<div class="book-page" data-of="${n}" role="tabpanel">
      ${page.intro ? `<p class="book-intro">${esc(page.intro)}</p>` : ''}
      ${page.art === 'wheel' ? '<canvas id="wheel" class="book-wheel"></canvas>' : ''}
      <div class="tiles">${page.items.map(tile).join('')}</div>
    </div>`,
    ).join('')}</div>
    <div class="book-foot"><button id="replay">✦ replay the tour</button></div>
  </div>`
}

/** Whether an element's text runs over more than one line. */
function wraps(el: Element) {
  const r = document.createRange()
  r.selectNodeContents(el)
  return new Set([...r.getClientRects()].map(b => Math.round(b.top))).size > 1
}

/** Everything but the canvases, rebuilt when something changed. */
function renderText(playing: boolean) {
  const l = link!
  const g = l.duel
  // The tour's wild-magic step shows a sample blizzard and its banner.
  const event = touring && TOUR_STEPS[touring.step]?.chaos ? 'blizzard' : chaosNow(g, playing)
  set(
    'banner',
    // Once the last blow has landed, the slot names the victor.
    !playing && g.winner !== undefined
      ? `<div class="banner won"><b>🏆 ${esc(l.nameOf(g.winner))} wins!</b></div>`
      : event
      ? `<div class="banner" style="border-color:${CHAOS_LOOK[event].color}"><b style="color:${CHAOS_LOOK[event].color}">${CHAOS_LOOK[event].icon} ${esc(CHAOS_INFO[event].name)}</b><br>${esc(CHAOS_INFO[event].effect)}</div>`
      : '',
  )
  const ids = Object.keys(g.players)
  // One line under the stage: each name on its wizard's side, in its coat color.
  // A long name wraps, always shown whole; when one wraps, both break, evenly, so they match.
  const players = (split: boolean) =>
    Object.entries(g.players)
      .map(([id, p]) => {
        const left = id === ids[0]
        const color = lookColor(p.look) ?? (left ? 'var(--host)' : 'var(--guest)')
        const state = playing || g.winner || !p.picked ? '' : '✦'
        const shown = split ? splitName(p.name).map(esc).join('<br>') : esc(p.name)
        const name = `<b class="pname" style="color:${color}" title="${esc(p.name)}">${shown}</b>`
        const chips = cooldownChips(p)
        const rest = (state ? `<span class="dim">${state}</span>` : '') + (chips ? `<span class="chips">${chips}</span>` : '')
        return `<div class="${left ? 'left' : 'right'}">${name}${rest}</div>`
      })
      .join('')
  set('players', players(false))
  if ([...document.querySelectorAll('#players .pname')].some(wraps)) set('players', players(true))
  // Starting over mid-duel: asked, or asked of me.
  const asker = g.restart
  const seatedMe = !!g.players[l.me]
  set(
    'ask',
    !asker || !seatedMe || g.winner !== undefined
      ? ''
      : asker === l.me
        ? `<div class="ask row">↻ You asked to restart. Waiting for ${esc(Object.entries(g.players).find(([id]) => id !== l.me)?.[1].name ?? 'the other player')}… <button id="ask-cancel">cancel</button></div>`
        : `<div class="ask row"><span><b>${esc(l.nameOf(asker))}</b> wants to restart the duel.</span> <button id="ask-yes">accept <span class="dim kbd">y</span></button><button id="ask-no">decline</button></div>`,
  )
  const on = (id: string, fn: () => void) => {
    const el = document.getElementById(id)
    if (el) el.onclick = fn
  }
  on('ask-cancel', () => void ask({ kind: 'decline' }))
  on('ask-yes', () => void ask({ kind: 'restart' }))
  on('ask-no', () => void ask({ kind: 'decline' }))
  // The cards, or the rematch, or the rulebook in their place.
  const book = rulesPage === null ? null : RULE_BOOK[rulesPage] ? rulesPage : 0
  const you = g.players[l.me]
  if (book !== null) {
    set('play', '')
    set('book', bookHtml())
    document.querySelectorAll<HTMLButtonElement>('#book [data-page]').forEach(b => {
      const on = Number(b.dataset.page) === book
      b.classList.toggle('on', on)
      b.setAttribute('aria-selected', String(on))
      b.onclick = () => ((rulesPage = Number(b.dataset.page)), (dirty = true))
    })
    document.querySelectorAll<HTMLElement>('#book .book-page').forEach(p => p.classList.toggle('on', Number(p.dataset.of) === book))
    on('replay', startTour)
    on('book-close', toggleRules)
    const wheel = document.getElementById('wheel') as HTMLCanvasElement | null
    if (wheel && !wheel.width) blit(wheel, drawWheel(), 23)
  } else if (l.spectating) {
    set('book', '')
    const names = Object.values(g.players).map(p => esc(p.name)).join(' vs ')
    set('play', `<p class="dim">Room full: you are watching ${names}. Same browser as a player? Each tab is its own seat: go back to that tab, or host a new room.</p>`)
  } else {
    set('book', '')
    if (g.winner !== undefined) {
      set(
        'play',
        `<canvas id="rematch" class="cards" style="width:${pct(REMATCH_COLS)}"></canvas><div class="keys" style="width:${pct(REMATCH_COLS)}"><span style="width:100%;color:var(--text)"><span class="kbd">r </span>rematch</span></div>`,
      )
      const card = document.getElementById('rematch')!
      // As an action card: lit under the mouse, not after a tap.
      card.onpointermove = e => (rematchLit = e.pointerType === 'mouse')
      card.onpointerleave = () => (rematchLit = false)
      card.onclick = () => void cast('rematch')
    } else {
      // As wide as the stage: one row of eight, or two of four when the page is narrow.
      const keys = (row: typeof CARDS) =>
        `<div class="keys">${row
          .map(c => `<span style="width:${100 / row.length}%;${you && legal(you, c.action, { duel: g }) ? 'color:var(--text)' : ''}"><span class="kbd">${c.key} </span>${c.action}</span>`)
          .join('')}</div>`
      set(
        'play',
        layout.rows.map((row, i) => `<canvas class="cards" data-row="${i}" data-cols="${layout.cols}"></canvas>${keys(row)}`).join(''),
      )
      document.querySelectorAll<HTMLCanvasElement>('#play canvas.cards').forEach(c => {
        const row = Number(c.dataset.row)
        const at = (e: MouseEvent) => Math.floor(((e.offsetX / c.clientWidth) * c.width) / layout.cols)
        // A finger has no hover: a tap would leave its card lit.
        c.onpointermove = e => (hover = e.pointerType === 'mouse' ? { row, i: at(e) } : null)
        c.onpointerleave = () => (hover = null)
        c.onclick = e => {
          const card = layout.rows[row]?.[at(e)]
          if (card) void cast(card.action)
        }
      })
    }
  }
  set(
    'log',
    l.log
      .slice(-40)
      .map(x => entryHtml(x, l.me))
      .join(''),
  )
  const log = document.getElementById('log')
  if (log) log.scrollTop = log.scrollHeight
}

/** The title shimmers on every page, the lobby too, so it keeps its own clock. */
function titleFrame() {
  const canvases = document.querySelectorAll<HTMLCanvasElement>('canvas.title-px')
  if (canvases.length) {
    const px = drawTitle(Date.now())
    canvases.forEach(c => blit(c, px, TITLE_COLS))
  }
  setTimeout(() => requestAnimationFrame(titleFrame), 60)
}
requestAnimationFrame(titleFrame)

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
  const sample = touring && TOUR_STEPS[touring.step]?.chaos && g.winner === undefined
  if (stage && sample) {
    // A blizzard on a copy of the duel, looping, for the tour's wild-magic step.
    const shown = { ...g, chaos: { event: 'blizzard' as const, round: g.round, until: g.round, before: {} } }
    blit(stage, drawStage(shown, STAGE_COLS, { now, chaosT: (now - touring!.t0) % CHAOS_MS }), STAGE_COLS)
  } else if (stage && touring && TOUR_STEPS[touring.step]?.emote && g.players[link.me]) {
    // Every emote in turn on my own wizard, for the tour's emote step.
    const since = now - touring.t0
    const emote = EMOTES[Math.floor(since / EMOTE_MS) % EMOTES.length]!
    blit(stage, drawStage(g, STAGE_COLS, { ...view, emotes: { [link.me]: { emote, t: since % EMOTE_MS } } }), STAGE_COLS)
  } else if (stage) blit(stage, drawStage(g, STAGE_COLS, view), STAGE_COLS)
  // The hand shows the duel as the stage does: chaos changes it only once the event has struck.
  const seen = cardsDuel(g, view)
  const you = seen.players[link.me]
  document.querySelectorAll<HTMLCanvasElement>('#play canvas.cards[data-row]').forEach(c => {
    const row = Number(c.dataset.row)
    const actions = layout.rows[row]?.map(x => x.action)
    if (!actions) return
    blit(c, drawCards(actions, you, now, { duel: seen }, hover?.row === row ? hover.i : -1, layout.cols), actions.length * layout.cols)
  })
  document.querySelectorAll<HTMLCanvasElement>('#book canvas.tile-card').forEach(c => blit(c, drawRuleCards([c.dataset.card as Action], now), CARD_COLS))
  const rematch = document.getElementById('rematch') as HTMLCanvasElement | null
  if (rematch) blit(rematch, drawRematch(now, rematchLit), REMATCH_COLS)
  else rematchLit = false
  renderTour()
}

// ─── keys, start ───────────────────────────────────────────────────────────

document.addEventListener('keydown', e => {
  if (!link?.room || e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.target as HTMLElement).tagName === 'INPUT') return
  const k = e.key.toLowerCase()
  if (picking) return void (k === 'escape' && closePicker())
  if (document.body.classList.contains('log-open')) return void (k === 'escape' && toggleLog(false))
  // The tour takes the keys while it is up: arrows to move, Esc to skip.
  if (touring) {
    if (k === 'escape') endTour()
    else if (k === 'arrowright') goTour(touring.step + 1)
    else if (k === 'arrowleft') goTour(touring.step - 1)
    return
  }
  const asker = link.duel.restart
  const cmd = shortcut(e.key, {
    rules: rulesPage !== null,
    over: link.duel.winner !== undefined,
    pages: RULE_BOOK.length,
    restartAsked: !!asker && asker !== link.me,
    emotes: emoting,
  })
  if (!cmd) return
  switch (cmd.kind) {
    case 'leave':
      return leave()
    case 'emotes':
      return toggleEmotes()
    case 'wizard':
      if (link.duel.players[link.me]) openPicker()
      return
    case 'emote':
      return void sendEmote(cmd.emote)
    case 'restart':
      return void ask({ kind: 'restart' })
    case 'rules':
      return toggleRules()
    case 'page':
      return void ((rulesPage = cmd.page), (dirty = true))
    case 'rematch':
      return void cast('rematch')
    case 'cast':
      return void cast(cmd.action)
  }
})

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) document.title = 'wizard duel'
})

setInterval(frame, FRAME_MS)

// The cards follow the page's width: redraw them when it crosses the breakpoint.
addEventListener('resize', () => {
  const next = cardLayout()
  if (next.cols !== layout.cols) {
    layout = next
    hover = null
  }
  // The names may wrap, or stop wrapping, at the new width.
  dirty = true
})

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
  seatFor(hashCode)
  const l = makeLink(name)
  const joined = l.join(hashCode)
  if (joined) {
    link = l
    setHash(joined)
    room()
  } else lobby()
} else lobby()
