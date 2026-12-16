// The first-time tour: eleven steps through the room page, in the wizard world's words.
// Pure: what each step says and points at, and when the tour is due. The page
// (main.ts) draws the spotlight and the dialog.

import type { Action } from '../../types'
import { AVATAR_HIT_COST, AVATAR_NEEDS, AVATAR_ROUNDS, CHAOS_FROM, COST, DRAIN_COOLDOWN, HEAL_AMOUNT, MAX_MANA, SHIELD_COOLDOWN, START_LIFE, START_MANA } from '../../hooks/game'

/** What a step lights up: the stage, your own wizard, cards, the stage with a sample chaos banner, the emote button with the stage, the header buttons. */
export type Target = { kind: 'stage' } | { kind: 'me' } | { kind: 'cards'; actions?: Action[] } | { kind: 'chaos' } | { kind: 'emote' } | { kind: 'header' }

export type TourStep = {
  title: string
  text: string
  target: Target
  /** Shows the element wheel under the text. */
  wheel?: boolean
  /** Plays a sample chaos event on the stage, with its banner. */
  chaos?: boolean
  /** Plays every emote in turn on your own wizard. */
  emote?: boolean
}

const crystals = (n: number) => `${n} crystal${n === 1 ? '' : 's'}`

export const TOUR_STEPS: TourStep[] = [
  {
    title: 'Welcome to the duelling grounds',
    target: { kind: 'stage' },
    text: `Two wizards face each other under the moon. Knock your rival from ${START_LIFE} ♥ to 0, and the duel is yours.`,
  },
  {
    title: 'That is you, apprentice',
    target: { kind: 'me' },
    text: 'Your hearts float above your head, your mana crystals glow at your feet. Click your wizard, or press w, any time to choose another look.',
  },
  {
    title: 'Your spellbook',
    target: { kind: 'cards' },
    text: 'Each round, both wizards choose one spell in secret. The spells are revealed together and clash at once. You may change your mind until your rival has chosen.',
  },
  {
    title: 'The three elements',
    target: { kind: 'cards', actions: ['fire', 'water', 'nature'] },
    wheel: true,
    text: `Each costs ${crystals(COST.fire)} and strikes for 1. Water douses fire, fire burns nature, nature drinks water. The dot in a card's corner shows its prey.`,
  },
  {
    title: 'Mana crystals',
    target: { kind: 'cards', actions: ['charge'] },
    text: `The blue pips on a card are its cost. You begin with ${crystals(START_MANA)} and can hold ${MAX_MANA}. Charge draws in one more, but leaves you open to a strike.`,
  },
  {
    title: 'Wards and healing',
    target: { kind: 'cards', actions: ['shield', 'heal'] },
    text: `Shield turns away every spell for a round, then needs ${SHIELD_COOLDOWN} rounds to recover. Heal restores ${HEAL_AMOUNT} ♥, but fails if you are struck. A red rune on a card counts the rounds until it is ready.`,
  },
  {
    title: 'Drain',
    target: { kind: 'cards', actions: ['drain'] },
    text: `Dark magic: 1 damage, and it steals one of your rival's crystals. Any element breaks it, and it needs ${DRAIN_COOLDOWN} rounds to recover.`,
  },
  {
    title: 'The Avatar State',
    target: { kind: 'cards', actions: ['avatar'] },
    text: `Hold all ${AVATAR_NEEDS} crystals and you can awaken the Avatar, for ${COST.avatar}. For ${AVATAR_ROUNDS} rounds every element strikes for 2 (and costs ${AVATAR_HIT_COST}), and charge draws 2. While you awaken, you cannot defend.`,
  },
  {
    title: 'Wild magic',
    target: { kind: 'chaos' },
    chaos: true,
    text: `From round ${CHAOS_FROM} the world itself casts a spell now and then: a blizzard, a volcano, an earthquake. It strikes both wizards alike and never deals damage. The banner under the stage says what it does.`,
  },
  {
    title: 'Words without words',
    target: { kind: 'emote' },
    emote: true,
    text: 'A duel is also a conversation. Open the emotes (e) and pick one (1–8): your wizard taunts, laughs, salutes, sulks or squares up, and a bubble says it for them. Your rival sees it at once; it changes nothing in the duel.',
  },
  {
    title: 'Your grimoire',
    target: { kind: 'header' },
    text: 'Forgot a rule? Open the rulebook (b). Restart asks your rival to begin anew, and the chat waits at the bottom. Now go, and may your spells fly true!',
  },
]

// ─── when it shows ──────────────────────────────────────────────────────────

/** 'due' until finished or skipped, then 'done'. Absent: a browser that played before the tour existed. */
export const TOUR_KEY = 'pairplay.tour'

type Store = { getItem(key: string): string | null; setItem(key: string, value: string): void }

/** On page load: a browser seen for the first time gets the tour, once. */
export function noteVisit(store: Store, firstVisit: boolean) {
  if (firstVisit && store.getItem(TOUR_KEY) === null) store.setItem(TOUR_KEY, 'due')
}

export function tourDue(store: Store) {
  return store.getItem(TOUR_KEY) === 'due'
}

/** Finished or skipped: it never starts by itself again (the rulebook can replay it). */
export function tourDone(store: Store) {
  store.setItem(TOUR_KEY, 'done')
}
