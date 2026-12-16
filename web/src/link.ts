// The co-op link in a browser: the same wire protocol as the Claude Code plugin
// (hooks/register.tsx), so a browser and a terminal can play each other. The
// host is the referee: it holds the hidden picks and decides every round.
// No DOM here: the page (main.ts) reads the public fields and calls the verbs.

import type { Action, ChaosEvent, Conn, Duel, Look, LogLine, Peer } from '../../types'
import { CHAOS_INFO, INITIAL_DUEL, acceptSnapshot, applyIntent, isChaosEvent, seat, summary, whyNot, type Intent } from '../../hooks/game'
import { PING_MS, PROTOCOL, livePeers, makeRoomCode, normalizeRoomCode, parseLine, retryDelay, type Envelope } from '../../hooks/protocol'
import { CHAOS_MS, roundMs, type StageView } from '../../hooks/scene'
import { EMOTE_GAP_MS, EMOTE_MS, isEmote, type Emote } from '../../hooks/emotes'

export type Clock = {
  now(): number
  after(ms: number, fn: () => void): () => void
  every(ms: number, fn: () => void): () => void
}

export type Deps = {
  /** This seat's player id: stable for the tab, so a reload keeps the seat. */
  id: string
  name: string
  clock: Clock
  publish(code: string, body: string): Promise<{ ok: boolean; status: number }>
  subscribe(code: string, since: () => string | undefined, onLine: (line: string) => void, onConn: (c: Conn) => void): () => void
  random(n: number): Uint8Array
  rand?: () => number
  /** Something public changed: redraw. */
  onChange(): void
  /** A round played out: worth a notification. */
  notify?(text: string): void
}

/** One round, laid out for the log: who cast what, who got hit, life after. */
export type RoundInfo = {
  n: number
  picks: { id: string; name: string; action: Action }[]
  hit: { id: string; name: string; dmg: number; stole: boolean } | null
  heals: { id: string; name: string; n: number }[]
  life: { id: string; name: string; life: number }[]
}

/** A log line: `text` always reads alone; rounds and chaos also carry their parts. */
export type Entry = Omit<LogLine, 'kind'> & {
  kind: LogLine['kind'] | 'round' | 'chaos' | 'over'
  round?: RoundInfo
  chaos?: ChaosEvent
}

export type Room = { code: string; role: 'host' | 'guest'; lastId?: string }

/** What survives a reload. */
export type Snapshot = {
  room: Room
  duel: Duel
  picks: Record<string, Action>
  mine: { round: number; action: Action } | null
  log: Entry[]
}

const HELLO_MS = 1500
const FIRST_PING_MS = 5000
const RESEND_MS = 3000
/** An emote sent longer ago than this is a replay: skipped. */
const EMOTE_STALE_MS = 10_000

export class Link {
  room: Room | null = null
  peers: Record<string, Peer> = {}
  log: Entry[] = []
  conn: Conn = 'off'
  duel: Duel = INITIAL_DUEL
  /** Host only: the round's hidden picks, never broadcast. */
  picks: Record<string, Action> = {}
  /** Guest only: what I cast this round, for the icon over my head. */
  mine: { round: number; action: Action } | null = null

  /** Who emoted last, and when: never part of the duel, gone on its own. */
  private emotes: Record<string, { emote: Emote; t0: number }> = {}
  private anim: { t0: number } | undefined
  private chaosAnim: { t0: number } | undefined
  private timers: (() => void)[] = []
  private unsubscribe: (() => void) | undefined
  private pending: { intent: Intent; states: number; tries: number } | undefined
  private statesSeen = 0
  private generation = 0
  /** The wizard picked here, sent to the host until the duel shows it. */
  private look: Look | undefined

  constructor(private d: Deps) {}

  get me() {
    return this.d.id
  }

  get name() {
    return this.d.name
  }

  get isHost() {
    return this.room?.role === 'host'
  }

  /** Both seats are taken by others: this visitor only watches. */
  get spectating() {
    return !!this.room && !this.duel.players[this.me] && Object.keys(this.duel.players).length >= 2
  }

  /** Seated in a duel nobody has won yet: leaving now gives it up. */
  get inDuel() {
    return !!this.room && !!this.duel.players[this.me] && Object.keys(this.duel.players).length >= 2 && this.duel.winner === undefined
  }

  livePeers() {
    return livePeers(this.peers, this.d.clock.now())
  }

  // ─── verbs ────────────────────────────────────────────────────────────────

  host(): string {
    const code = makeRoomCode(this.d.random(8))
    this.enter(code, 'host')
    return code
  }

  /** Joins room `raw` (sloppy typing is fine); null: not a room code. */
  join(raw: string): string | null {
    const code = normalizeRoomCode(raw)
    if (!code) return null
    this.enter(code, 'guest')
    return code
  }

  leave() {
    const r = this.room
    if (!r) return
    void this.send('bye')
    this.detach()
    this.addLog('you', `left room ${r.code}`)
  }

  /** Lets go of the room without a word: the tab is closing, or a test reloads. */
  detach() {
    this.stop()
    this.room = null
    this.peers = {}
    this.conn = 'off'
    this.changed()
  }

  async say(text: string) {
    if (!this.room) return false
    this.addLog(this.d.name, text, 'chat')
    return this.send('say', text)
  }

  /** Plays an emote on both stages; false: not seated, or too soon after the last. */
  async emote(e: Emote) {
    if (!this.room || !this.duel.players[this.me]) return false
    const now = this.d.clock.now()
    const last = this.emotes[this.me]
    if (last && now - last.t0 < EMOTE_GAP_MS) return false
    this.emotes = { ...this.emotes, [this.me]: { emote: e, t0: now } }
    this.changed()
    void this.send('emote', { emote: e, at: now })
    return true
  }

  /** Casts or asks for the rematch; answers what happened, for the page to show. */
  async act(intent: Intent): Promise<string> {
    if (!this.room) return 'Not in a room.'
    if (this.spectating) return 'room full: you are watching'
    const p = this.duel.players[this.me]
    if (intent.kind === 'act') {
      const why = p ? whyNot(p, intent.action, { duel: this.duel }) : 'not seated'
      if (why) return `${describe(intent)}: ${why}`
    }
    if (!this.isHost) {
      if (intent.kind === 'act') this.mine = { round: this.duel.round, action: intent.action }
      this.pending = { intent, states: this.statesSeen, tries: 0 }
      this.later(RESEND_MS, () => this.resend())
      this.changed()
      void this.send('intent', intent)
      return `${describe(intent)} sent to host`
    }
    const d = this.hostApply(this.me, this.d.name, intent)
    if (!d) return `${describe(intent)}: not allowed now`
    return describe(intent)
  }

  /** Picks this player's wizard: kept for the next room, sent as soon as there is a seat. */
  setLook(look: Look) {
    this.look = look
    this.syncLook()
  }

  /** Whether the duel already shows the picked wizard (or none is picked). */
  private lookShown() {
    const want = this.look
    const has = this.duel.players[this.me]?.look
    return !want || (!!has && has.figure === want.figure && has.coat === want.coat && has.head === want.head)
  }

  private syncLook() {
    if (!this.room || !this.duel.players[this.me] || this.lookShown() || this.pending?.intent.kind === 'look') return
    void this.act({ kind: 'look', look: this.look! })
  }

  snapshot(): Snapshot | null {
    if (!this.room) return null
    return { room: this.room, duel: this.duel, picks: this.picks, mine: this.mine, log: this.log.slice(-50) }
  }

  /** Back into the room a reload left: the host keeps the duel it referees. */
  restore(s: Snapshot) {
    this.room = s.room
    // A chaos event the game has since dropped would have no look, no words: forget it.
    this.duel = s.duel.chaos && !isChaosEvent(s.duel.chaos.event) ? withoutChaos(s.duel) : s.duel
    this.picks = s.picks
    this.mine = s.mine
    this.log = s.log
    this.start()
  }

  /** What the stage needs at `now`; `playing`: a round is still animating. */
  frame(now: number): { view: StageView; playing: boolean } {
    const d = this.duel
    if (this.anim && now - this.anim.t0 >= roundMs(d)) this.anim = undefined
    if (this.chaosAnim && !this.anim && now - this.chaosAnim.t0 >= CHAOS_MS) this.chaosAnim = undefined
    const t = this.anim ? now - this.anim.t0 : undefined
    let myPick: Action | undefined
    if (d.players[this.me]?.picked) {
      if (this.isHost) myPick = this.picks[this.me]
      else if (this.mine?.round === d.round) myPick = this.mine.action
    }
    const ct = this.chaosAnim ? now - this.chaosAnim.t0 : undefined
    const chaosT = ct !== undefined && ct >= 0 && ct < CHAOS_MS ? ct : undefined
    const emotes = Object.fromEntries(
      Object.entries(this.emotes)
        .map(([id, e]) => [id, { emote: e.emote, t: now - e.t0 }] as const)
        .filter(([, e]) => e.t >= 0 && e.t < EMOTE_MS),
    )
    const view: StageView = {
      me: this.me,
      now,
      ...(Object.keys(emotes).length ? { emotes } : {}),
      ...(t !== undefined ? { t } : {}),
      ...(myPick ? { myPick } : {}),
      ...(chaosT !== undefined ? { chaosT } : {}),
    }
    return { view, playing: this.anim !== undefined }
  }

  nameOf(id: string) {
    return id === this.me ? this.d.name : (this.duel.players[id]?.name ?? '?')
  }

  // ─── the room ─────────────────────────────────────────────────────────────

  private enter(code: string, role: Room['role']) {
    if (this.room?.code === code) return
    if (this.room) void this.send('bye')
    this.stop()
    this.room = { code, role }
    this.duel = role === 'host' ? (seat(INITIAL_DUEL, this.me, this.d.name) ?? INITIAL_DUEL) : INITIAL_DUEL
    this.picks = {}
    this.peers = {}
    this.mine = null
    this.addLog('you', `${role === 'host' ? 'hosting' : 'joined'} room ${code}`)
    this.start()
    this.syncLook()
  }

  private start() {
    const r = this.room
    if (!r) return
    this.stop()
    const gen = this.generation
    this.unsubscribe = this.d.subscribe(
      r.code,
      () => this.room?.lastId,
      line => gen === this.generation && this.receive(line),
      c => {
        if (gen !== this.generation) return
        this.conn = c
        this.changed()
      },
    )
    // Announce once the stream had a moment to open, so the answer isn't missed.
    this.later(HELLO_MS, () => void this.send('hello'))
    const ping = () => void this.send('ping', { seq: this.duel.seq })
    this.later(FIRST_PING_MS, ping)
    this.timers.push(this.d.clock.every(PING_MS, ping))
  }

  private stop() {
    this.generation++
    this.unsubscribe?.()
    this.unsubscribe = undefined
    for (const cancel of this.timers) cancel()
    this.timers = []
    this.pending = undefined
    this.emotes = {}
    this.anim = undefined
    this.chaosAnim = undefined
  }

  private later(ms: number, fn: () => void) {
    this.timers.push(this.d.clock.after(ms, fn))
  }

  private changed() {
    this.d.onChange()
  }

  private addLog(who: string, text: string, kind: Entry['kind'] = 'info', extra: Pick<Entry, 'round' | 'chaos'> = {}) {
    this.log = [...this.log, { t: this.d.clock.now(), who, text, kind, ...extra }].slice(-200)
    this.changed()
  }

  // ─── the wire ─────────────────────────────────────────────────────────────

  /** Publishes, retrying with backoff; false once it gave up or the room changed. */
  private async send(type: string, payload?: unknown): Promise<boolean> {
    const r = this.room
    if (!r) return false
    const gen = this.generation
    const env: Envelope = { v: PROTOCOL, from: this.me, name: this.d.name, type, ...(payload !== undefined ? { payload } : {}) }
    for (let attempt = 0; ; attempt++) {
      let status = 0
      let why = ''
      try {
        const res = await this.d.publish(r.code, JSON.stringify(env))
        if (res.ok) return true
        status = res.status
        why = `HTTP ${res.status}`
      } catch (err) {
        why = String(err)
      }
      const wait = retryDelay(attempt, status)
      if (wait === null) {
        this.addLog('relay', `send failed: ${why}`)
        return false
      }
      await new Promise<void>(done => this.d.clock.after(wait, done))
      if (gen !== this.generation) return false
    }
  }

  private receive(line: string) {
    const msg = parseLine(line)
    if (msg.kind === 'open') {
      this.conn = 'live'
      this.changed()
      return
    }
    if (msg.kind !== 'message' || !this.room) return
    this.room = { ...this.room, lastId: msg.id }
    if (msg.env.from === this.me) return
    this.handle(msg.env)
    this.changed()
  }

  /** Marks the sender alive; true when it was not known yet. */
  private seen(env: Envelope) {
    const isNew = !this.peers[env.from]
    this.peers = { ...this.peers, [env.from]: { name: env.name, lastSeen: this.d.clock.now() } }
    return isNew
  }

  private handle(env: Envelope) {
    switch (env.type) {
      case 'hello':
        if (this.seen(env)) this.addLog(env.name, 'joined')
        void this.send('here')
        if (this.isHost) this.hostSeat(env.from, env.name)
        return
      case 'here':
      case 'ping': {
        if (this.seen(env)) this.addLog(env.name, 'is here')
        // Pings carry the sender's duel seq: whoever is behind catches up.
        const theirs = (env.payload as { seq?: unknown } | undefined)?.seq
        if (typeof theirs !== 'number') return
        if (this.isHost) {
          if (theirs < this.duel.seq) void this.send('state', this.duel)
        } else if (theirs > this.duel.seq) void this.send('sync')
        return
      }
      case 'sync':
        if (this.isHost) void this.send('state', this.duel)
        return
      case 'bye': {
        const { [env.from]: _gone, ...rest } = this.peers
        this.peers = rest
        this.addLog(env.name, 'left')
        return
      }
      case 'say':
        this.seen(env)
        this.addLog(env.name, String(env.payload ?? '').slice(0, 500), 'chat')
        return
      case 'emote': {
        this.seen(env)
        // Only a seated wizard, only a known emote, only a fresh one (not replayed after a reconnect).
        const { emote, at } = (env.payload ?? {}) as { emote?: unknown; at?: unknown }
        const now = this.d.clock.now()
        const fresh = typeof at === 'number' && Math.abs(now - at) < EMOTE_STALE_MS
        if (isEmote(emote) && fresh && this.duel.players[env.from]) this.emotes = { ...this.emotes, [env.from]: { emote, t0: now } }
        return
      }
      case 'intent':
        this.seen(env)
        // Answered even when refused: the guest learns the truth either way.
        if (this.isHost && !this.hostApply(env.from, env.name, env.payload)) void this.send('state', this.duel)
        return
      case 'state':
        this.seen(env)
        if (!this.isHost) {
          this.statesSeen++
          const before = this.duel
          this.duel = acceptSnapshot(before, env.payload)
          this.onDuelChange(before, this.duel)
          // Seated now, or the host missed it: send the picked wizard.
          if (this.pending?.intent.kind === 'look' && this.lookShown()) this.pending = undefined
          this.syncLook()
        }
        return
    }
  }

  // ─── the referee (host) ───────────────────────────────────────────────────

  private hostSeat(id: string, name: string) {
    this.duel = seat(this.duel, this.me, this.d.name) ?? this.duel
    this.duel = seat(this.duel, id, name) ?? this.duel
    void this.send('state', this.duel)
  }

  /** The one place the duel changes: on the host, then broadcast as a snapshot. */
  private hostApply(id: string, name: string, intent: unknown): Duel | null {
    this.duel = seat(this.duel, this.me, this.d.name) ?? this.duel
    this.duel = seat(this.duel, id, name) ?? this.duel
    const before = this.duel
    const next = applyIntent({ duel: before, picks: this.picks }, id, intent, this.d.rand)
    if (!next) return null
    this.picks = next.picks
    this.duel = next.duel
    void this.send('state', next.duel)
    this.onDuelChange(before, next.duel)
    this.changed()
    return next.duel
  }

  /** No snapshot since the cast went out: say it again, a few times at most. */
  private resend() {
    const p = this.pending
    if (!p || this.statesSeen > p.states) {
      this.pending = undefined
      return
    }
    if (p.tries >= 3) {
      this.pending = undefined
      this.addLog('relay', 'host did not answer; try again')
      return
    }
    p.tries++
    void this.send('intent', p.intent)
    this.later(RESEND_MS, () => this.resend())
  }

  // ─── playing it out ───────────────────────────────────────────────────────

  /** A round just resolved: play it. A first snapshot (joining late) is not replayed. */
  private onDuelChange(before: Duel, after: Duel) {
    if (before.seq === 0 || !after.last || after.last.round === before.last?.round) return
    const ms = roundMs(after)
    const now = this.d.clock.now()
    this.later(ms, () => {
      const won = after.winner !== undefined ? `${this.nameOf(after.winner)} wins!` : ''
      const text = this.roundText(after)
      const round = this.roundInfo(after)
      this.addLog('⚔', text, 'round', round ? { round } : {})
      if (won) this.addLog('⚔', summary(after), 'over')
      this.d.notify?.(won ? `${text} · ${won}` : text)
    })
    const ch = after.chaos
    if (ch && ch.round === after.round && ch.round !== before.chaos?.round) {
      this.chaosAnim = { t0: now + ms }
      this.later(ms, () => {
        const info = CHAOS_INFO[ch.event]
        this.addLog('chaos', `${info.name}: ${info.effect}`, 'chaos', { chaos: ch.event })
      })
    }
    this.anim = { t0: now }
  }

  private roundInfo(d: Duel): RoundInfo | undefined {
    if (!d.last) return undefined
    const { round, picks, loser, dmg, stole, healed } = d.last
    const who = (id: string) => ({ id, name: this.nameOf(id) })
    return {
      n: round,
      picks: Object.entries(picks).map(([id, action]) => ({ ...who(id), action })),
      hit: loser ? { ...who(loser), dmg, stole } : null,
      heals: Object.entries(healed).map(([id, n]) => ({ ...who(id), n })),
      life: Object.entries(d.players).map(([id, p]) => ({ ...who(id), life: p.life })),
    }
  }

  private roundText(d: Duel) {
    if (!d.last) return ''
    const { round, picks, loser, dmg, stole, healed } = d.last
    const vs = Object.entries(picks).map(([id, a]) => `${this.nameOf(id)} ${a}`).join(' vs ')
    const what = [
      ...(loser ? [`${this.nameOf(loser)} -${dmg}${stole ? ', 1 mana stolen' : ''}`] : []),
      ...Object.entries(healed).map(([id, n]) => `${this.nameOf(id)} +${n}`),
    ]
    return `round ${round}: ${vs} → ${what.length ? what.join(', ') : 'no damage'}`
  }
}

function withoutChaos({ chaos: _gone, ...d }: Duel): Duel {
  return d
}

function describe(intent: Intent) {
  return intent.kind === 'act' ? intent.action : intent.kind
}
