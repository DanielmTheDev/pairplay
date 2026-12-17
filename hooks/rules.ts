// The rulebook, pure: pages of coloured lines, built from the game's own numbers so it
// never says what the game no longer does. The pane draws them (./register.tsx).

import type { Action, ChaosEvent, Element } from '../types'
import {
  AVATAR_COOLDOWN,
  AVATAR_HIT_COST,
  AVATAR_NEEDS,
  AVATAR_ROUNDS,
  CHAOS_BY,
  CHAOS_CHANCE,
  CHAOS_EVENTS,
  CHAOS_FROM,
  CHAOS_INFO,
  COST,
  DRAIN_COOLDOWN,
  HEAL_AMOUNT,
  HEAL_COOLDOWN,
  MAX_MANA,
  SHIELD_COOLDOWN,
  START_LIFE,
  START_MANA,
  prey,
} from './game'

export type Span = { text: string; color?: string; bold?: boolean; dim?: boolean }
export type RuleLine = Span[]
/** `art`: a drawing over the lines, the cards or the element wheel. */
export type RulePage = { title: string; art?: 'cards' | 'wheel'; lines: RuleLine[] }

/** Each event's icon and colour: the banner's frame, the rulebook's names. */
export const CHAOS_LOOK: Record<ChaosEvent, { icon: string; color: string }> = {
  blizzard: { icon: '❄', color: '#9fdcff' },
  lightning: { icon: '⚡', color: '#fff27a' },
  volcano: { icon: '🌋', color: '#ff7a1a' },
  rain: { icon: '🌧', color: '#8fc8ff' },
  quake: { icon: '🌍', color: '#c2a57a' },
  rift: { icon: '🌀', color: '#b06cff' },
  tornado: { icon: '🌪', color: '#d8dce8' },
}

const MANA = '#3de0f0'
const COOLDOWN = '#ff6b6b'
const LIFE = '#e8334a'
const GOLD = '#e8b830'
const INK = '#e9e6f6'
/** Each action's colour: the rulebook's names, the page's log. */
export const ACTION_COLOR: Record<Action, string> = {
  pass: '#b8b8c8',
  charge: '#ffe94a',
  shield: '#8ad8ff',
  drain: '#b85cff',
  heal: '#5cff8a',
  avatar: '#9ff0ff',
  fire: '#ff8c1f',
  water: '#5cc8ff',
  nature: '#7ad65a',
}

/** The cards the actions page draws, in the pane's order. */
export const RULE_CARDS: Action[] = ['fire', 'water', 'nature', 'drain', 'charge', 'shield', 'heal', 'avatar']

export const lineText = (l: RuleLine) => l.map(s => s.text).join('')

const gems = (n: number) => (n ? '◆'.repeat(n) : 'free')
const cooldown = (n: number): Span[] => [{ text: ` · ${n}-round cooldown`, color: COOLDOWN }]

function action(name: string, color: string, cost: number, what: string, cd?: number): RuleLine {
  return [{ text: name, color, bold: true }, { text: ' ' }, { text: gems(cost), color: MANA }, { text: ` ${what}`, dim: true }, ...(cd ? cooldown(cd) : [])]
}

function rule(label: string, what: string, color = INK): RuleLine {
  return [{ text: label, color, bold: true }, { text: ` ${what}`, dim: true }]
}

/** "water beats fire · fire beats nature · nature beats water", each in its colour. */
function wheel(): RuleLine {
  const order: Element[] = ['water', 'fire', 'nature']
  return order.flatMap((a, i) => [
    ...(i ? [{ text: ' · ', dim: true }] : []),
    { text: a, color: ACTION_COLOR[a], bold: true },
    { text: ' beats ' },
    { text: prey(a), color: ACTION_COLOR[prey(a)], bold: true },
  ])
}

export const RULE_PAGES: RulePage[] = [
  {
    title: 'Actions',
    art: 'cards',
    lines: [
      action('charge', ACTION_COLOR.charge, COST.charge, `+1 mana (+2 in the Avatar State). Not at ${MAX_MANA} mana`),
      action('shield', ACTION_COLOR.shield, COST.shield, 'blocks all damage and mana theft this round', SHIELD_COOLDOWN),
      [
        { text: 'fire', color: ACTION_COLOR.fire, bold: true },
        { text: ' · ', dim: true },
        { text: 'water', color: ACTION_COLOR.water, bold: true },
        { text: ' · ', dim: true },
        { text: 'nature', color: ACTION_COLOR.nature, bold: true },
        { text: ' ' },
        { text: gems(COST.fire), color: MANA },
        { text: ' 1 damage if it lands. The dot on a card is what it beats', dim: true },
      ],
      action('drain', ACTION_COLOR.drain, COST.drain, '1 damage and steals 1 mana; loses to any element', DRAIN_COOLDOWN),
      action('heal', ACTION_COLOR.heal, COST.heal, `+${HEAL_AMOUNT} life, up to ${START_LIFE}; fizzles if you are hit`, HEAL_COOLDOWN),
      action('avatar', ACTION_COLOR.avatar, COST.avatar, `needs ${AVATAR_NEEDS} mana; boosts you for ${AVATAR_ROUNDS} rounds (page 3)`, AVATAR_COOLDOWN),
    ],
  },
  {
    title: 'Clashes',
    art: 'wheel',
    lines: [
      wheel(),
      [],
      rule('element vs element', 'the winner deals 1 (2 from an avatar); same element, a tie'),
      rule('element vs drain', 'the element wins; no mana is stolen'),
      rule('element vs heal', 'it hits, and the heal fizzles'),
      rule('drain vs heal', 'the drain hits and steals; the heal fizzles'),
      rule('anything vs shield', 'blocked; a heal behind a shield still heals'),
      rule('anything vs charge', 'it lands; a charge still gains its mana'),
      rule('heal vs heal', 'both heal'),
    ],
  },
  {
    title: 'Avatar',
    lines: [
      rule('enter', `at ${AVATAR_NEEDS} mana, costs ${gems(COST.avatar)}. You don't attack that round and take any hit`, GOLD),
      rule('boost', `for ${AVATAR_ROUNDS} rounds every element costs ${gems(AVATAR_HIT_COST)} and hits for 1 more; short of that, it's cast plain`, GOLD),
      rule('charge', 'gives +2 mana', GOLD),
      rule('then', `${AVATAR_COOLDOWN} rounds of cooldown. A Time Rift ends the cooldown, never the Avatar State`, GOLD),
    ],
  },
  {
    title: 'Chaos',
    lines: [
      [
        {
          text: `From round ${CHAOS_FROM}, a 1 in ${Math.round(1 / CHAOS_CHANCE)} chance each round; at least one by round ${CHAOS_BY}, never two in a row. The same for both, never a hit.`,
          dim: true,
        },
      ],
      ...CHAOS_EVENTS.map(e => [
        { text: `${CHAOS_LOOK[e].icon} ${CHAOS_INFO[e].name}`, color: CHAOS_LOOK[e].color, bold: true },
        { text: ` ${CHAOS_INFO[e].effect}` },
      ]),
    ],
  },
  {
    title: 'Rounds',
    lines: [
      rule('1 pick', 'both pick in secret; you can change yours until the other has picked'),
      rule('2 reveal', 'both picks show at once, and mana is paid'),
      rule('3 clash', 'shields block, elements fight, drains steal, heals land or fizzle'),
      rule('4 chaos', 'now and then an event strikes, for the next round'),
      rule('5 cooldowns', 'count down by one'),
      [],
      [{ text: 'public ', bold: true }, { text: 'life', color: LIFE }, { text: ', ' }, { text: 'mana', color: MANA }, { text: ', ' }, { text: 'cooldowns', color: COOLDOWN }, { text: ', Avatar rounds, who has picked', dim: true }],
      rule('hidden', 'the pick itself, until both have picked'),
      rule('win', 'bring the other to 0 life'),
      rule('start · rematch', `${START_LIFE} life and ${START_MANA} mana each; no cooldowns, no chaos`),
    ],
  },
]

/** One tile of the browser's rulebook: a card or an icon, a name, one short line, its cost and cooldown. */
export type BookItem = { name: string; color: string; text: string; card?: Action; icon?: string; cost?: number; cooldown?: number }
/** A page of the browser's rulebook: a tab, an optional line over the tiles, the wheel maybe. */
export type BookPage = { title: string; icon: string; intro?: string; art?: 'wheel'; items: BookItem[] }

const SPELL_TEXT: Record<Exclude<Action, 'pass'>, string> = {
  fire: `1 damage · beats ${prey('fire')}`,
  water: `1 damage · beats ${prey('water')}`,
  nature: `1 damage · beats ${prey('nature')}`,
  drain: '1 damage, steals 1 mana · elements beat it',
  charge: `+1 mana, up to ${MAX_MANA}`,
  shield: 'blocks every hit this round',
  heal: `+${HEAL_AMOUNT} life · fizzles if you are hit`,
  avatar: `at ${AVATAR_NEEDS} mana: ${AVATAR_ROUNDS} boosted rounds`,
}
const SPELL_COOLDOWN: Partial<Record<Action, number>> = { shield: SHIELD_COOLDOWN, drain: DRAIN_COOLDOWN, heal: HEAL_COOLDOWN, avatar: AVATAR_COOLDOWN }

/** Each event in a few words, for the book; the banner keeps the game's own line. */
const CHAOS_SHORT: Record<ChaosEvent, string> = {
  blizzard: 'both drop to 0 mana',
  lightning: `both jump to ${MAX_MANA} mana`,
  volcano: `elements hit for 1 more, ${CHAOS_INFO.volcano.rounds} rounds`,
  rain: 'both +1 life',
  quake: 'no shields this round',
  rift: 'every cooldown resets',
  tornado: 'both get the average mana',
}

export const RULE_BOOK: BookPage[] = [
  {
    title: 'Spells',
    icon: '✨',
    intro: `Both pick in secret, then reveal. Take your rival from ${START_LIFE} ♥ to 0.`,
    items: RULE_CARDS.map(a => ({ name: a, color: ACTION_COLOR[a], text: SPELL_TEXT[a as Exclude<Action, 'pass'>], card: a, cost: COST[a], cooldown: SPELL_COOLDOWN[a] })),
  },
  {
    title: 'Clashes',
    icon: '⚔️',
    art: 'wheel',
    items: [
      { name: 'element vs element', color: ACTION_COLOR.fire, text: 'the winner hits for 1; same element ties', icon: '⚔️' },
      { name: 'element vs drain', color: ACTION_COLOR.drain, text: 'the element wins, no mana is stolen', icon: '🔮' },
      { name: 'any hit vs heal', color: ACTION_COLOR.heal, text: 'it lands, and the heal fizzles', icon: '✚' },
      { name: 'any hit vs shield', color: ACTION_COLOR.shield, text: 'blocked; a heal behind it still heals', icon: '🛡️' },
      { name: 'any hit vs charge', color: ACTION_COLOR.charge, text: 'it lands; the charge still gains mana', icon: '⚡' },
      { name: 'heal vs heal', color: ACTION_COLOR.heal, text: 'both heal', icon: '💚' },
    ],
  },
  {
    title: 'Avatar',
    icon: '🌟',
    intro: `Save up ${AVATAR_NEEDS} mana, then become something more.`,
    items: [
      { name: 'enter', color: GOLD, text: `costs ${COST.avatar} mana; you don't attack that round`, card: 'avatar', cost: COST.avatar },
      { name: 'boost', color: GOLD, text: `${AVATAR_ROUNDS} rounds: elements cost ${AVATAR_HIT_COST} and hit for 1 more`, icon: '🔥' },
      { name: 'charge', color: ACTION_COLOR.charge, text: 'gives +2 mana while it lasts', icon: '⚡' },
      { name: 'then', color: COOLDOWN, text: `${AVATAR_COOLDOWN} rounds before you can enter again`, icon: '⏳', cooldown: AVATAR_COOLDOWN },
    ],
  },
  {
    title: 'Chaos',
    icon: '🌀',
    intro: `From round ${CHAOS_FROM}, now and then. Strikes both, never hurts.`,
    items: CHAOS_EVENTS.map(e => ({ name: CHAOS_INFO[e].name, color: CHAOS_LOOK[e].color, text: CHAOS_SHORT[e], icon: CHAOS_LOOK[e].icon })),
  },
]

/** The actions by cost, for the help: "pass | charge | shield (0 mana) · …". */
const HELP_ORDER: Action[] = ['pass', 'charge', 'shield', 'fire', 'water', 'nature', 'drain', 'heal', 'avatar']
const byCost = [...new Set(HELP_ORDER.map(a => COST[a]))]
  .map(n => `${HELP_ORDER.filter(a => COST[a] === n).join(' | ')} (${n} mana${n === COST.avatar ? `, at ${AVATAR_NEEDS}` : ''})`)
  .join(' · ')

export const HELP = [
  '/coop host          create a room, share the code',
  '/coop join <code> [relay]  join the other player',
  '/coop relay [url]   show or switch the relay (both players)',
  '/coop say <text>    chat (or type in the pane)',
  `/coop <action>      ${byCost}`,
  '/coop rules         the rulebook (b in the pane)',
  '/coop rematch       new duel after one is won',
  '/coop leave         leave the room',
  '/coop               open the pane',
].join('\n')
