export type Room = { code: string; lastId?: string; role?: 'host' | 'guest' }

export type Element = 'fire' | 'water' | 'nature'

/** `pass`: does nothing, always allowed, so nobody is ever stuck. */
export type Action = 'pass' | 'charge' | 'shield' | 'drain' | 'heal' | 'avatar' | Element

/** What the world throws at both players, now and then. */
export type ChaosEvent = 'blizzard' | 'lightning' | 'volcano' | 'rain' | 'quake' | 'rift' | 'tornado'

/** A player's wizard: one of the figures, a coat color, a head color (indices into scene.ts's lists). */
export type Look = { figure: number; coat: number; head: number }

/** Public: everything but the pick. The cooldowns count rounds left before that action is back. */
export type Player = {
  name: string
  life: number
  mana: number
  picked: boolean
  shieldCooldown: number
  drainCooldown: number
  healCooldown: number
  /** Rounds of the Avatar State left: its elements hit and its charges gain 1 more. */
  avatarRounds: number
  avatarCooldown: number
  /** The wizard they picked; absent: the classic host or guest sprite. */
  look?: Look
}

/** A chaos event: struck at the start of `round`, holds through `until`. */
export type Chaos = {
  event: ChaosEvent
  round: number
  until: number
  /** Life, mana and cooldowns just before it struck, for the stage and the cards to change them on cue. */
  before: Record<string, { life: number; mana: number } & Partial<Pick<Player, 'shieldCooldown' | 'drainCooldown' | 'healCooldown' | 'avatarCooldown'>>>
}

/** A resolved round. At most one player is hit: `loser`, for `dmg`. */
export type RoundResult = {
  round: number
  picks: Record<string, Action>
  loser: string | null
  dmg: number
  /** Drain landed and took a mana. */
  stole: boolean
  /** Who healed, by how much (not hit while healing). */
  healed: Record<string, number>
  /** Who was in the Avatar State this round. */
  buffed: string[]
}

/** Public duel state: what the host broadcasts. Picks stay on the host until a round resolves. */
export type Duel = {
  seq: number
  round: number
  players: Record<string, Player>
  last?: RoundResult
  winner?: string
  /** How often each action was picked this game, counted once revealed. */
  tally?: Partial<Record<Action, number>>
  /** The latest chaos event, and how many struck this game. */
  chaos?: Chaos
  chaosCount?: number
  /** Who asked to start over mid-duel; the other accepts by asking too, or declines. */
  restart?: string
}

export type Peer = { name: string; lastSeen: number }

export type LogLine = { t: number; who: string; text: string; kind: 'chat' | 'info' }

/** idle: the relay's room went quiet; checked every IDLE_RETRY_MS, woken by acting. */
export type Conn = 'off' | 'connecting' | 'live' | 'retrying' | 'idle'

declare module 'claude-code' {
  interface PluginState {
    'wizard-duel': {
      room: Shaped<Room | null>
      peers: Shaped<Record<string, Peer>>
      log: Shaped<LogLine[]>
      conn: Conn
      relay: Shaped<string | null>
      game: Shaped<Duel>
      picks: Record<string, Action>
      mine: { round: number; action: Action } | null
      /** The rulebook page open in the pane; null: the duel. */
      rules: number | null
    }
  }
}
