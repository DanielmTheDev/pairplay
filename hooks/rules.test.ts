import { expect, test } from 'claude-code/testing'

import { AVATAR_COOLDOWN, AVATAR_ROUNDS, CHAOS_EVENTS, CHAOS_INFO, COST, DRAIN_COOLDOWN, HEAL_COOLDOWN, SHIELD_COOLDOWN } from './game'
import { CHAOS_LOOK, HELP, RULE_BOOK, RULE_CARDS, RULE_PAGES, lineText } from './rules'

const page = (title: string) => {
  const p = RULE_PAGES.find(p => p.title === title)
  if (!p) throw new Error(`no page ${title}`)
  return p.lines.map(lineText)
}
const line = (title: string, re: RegExp) => page(title).find(l => re.test(l))

test('rules: five pages, in reading order', async () => {
  expect(RULE_PAGES.map(p => p.title)).toEqual(['Actions', 'Clashes', 'Avatar', 'Chaos', 'Rounds'])
  expect(RULE_PAGES.find(p => p.title === 'Actions')?.art).toBe('cards')
  expect(RULE_PAGES.find(p => p.title === 'Clashes')?.art).toBe('wheel')
})

test('rules: actions page shows every action, its cost from the game and its cooldown', async () => {
  // No pass: charge or an element is always to hand.
  expect(page('Actions').join('\n')).not.toMatch(/\bpass\b/)
  expect(page('Clashes').join('\n')).not.toMatch(/\bpass\b/)
  expect(page('Avatar').join('\n')).not.toMatch(/\bpass\b/)
  expect(line('Actions', /^charge/)).toMatch(/free/)
  // The elements cost 1: one mana gem, never "free".
  const elements = line('Actions', /^fire · water · nature/)
  expect(elements).toMatch(/◆ /)
  expect(elements).not.toMatch(/free|◆◆/)
  expect(line('Actions', /^shield/)).toMatch(new RegExp(`${SHIELD_COOLDOWN}-round cooldown`))
  expect(line('Actions', /^drain/)).toMatch(new RegExp(`${DRAIN_COOLDOWN}-round cooldown`))
  expect(line('Actions', /^heal/)).toMatch(new RegExp(`${HEAL_COOLDOWN}-round cooldown`))
  // Entering the Avatar State costs 1, like an element.
  expect(line('Actions', /^avatar/)).toMatch(/^avatar ◆ /)
  expect(line('Actions', /^avatar/)).toMatch(new RegExp(`${AVATAR_COOLDOWN}-round cooldown`))
})

test('rules: clashes page names the element wheel', async () => {
  expect(page('Clashes').join('\n')).toMatch(/water beats fire.*fire beats nature.*nature beats water/)
  expect(page('Clashes').join('\n')).not.toMatch(/Eclipse/)
})

test('rules: avatar page uses the game numbers', async () => {
  const text = page('Avatar').join('\n')
  expect(text).toMatch(new RegExp(`${AVATAR_ROUNDS} rounds`))
  expect(text).toMatch(/costs ◆\. /)
  expect(text).toMatch(/every element costs ◆◆/)
})

test('rules: chaos page lists every event with its effect, in its colour', async () => {
  const lines = RULE_PAGES.find(p => p.title === 'Chaos')!.lines
  for (const e of CHAOS_EVENTS) {
    const l = lines.find(l => lineText(l).includes(CHAOS_INFO[e].name))
    expect(l).toBeDefined()
    expect(lineText(l!)).toContain(CHAOS_INFO[e].effect)
    expect(l![0]).toMatchObject({ text: `${CHAOS_LOOK[e].icon} ${CHAOS_INFO[e].name}`, color: CHAOS_LOOK[e].color })
  }
})

test('help: costs come from the game, the rulebook is named', async () => {
  expect(HELP).not.toMatch(/free/)
  expect(HELP).toMatch(/fire \| water \| nature \| drain \| heal \| avatar \(1 mana, at 3\)/)
  expect(HELP).toMatch(/\/coop rules/)
})

// The browser's rulebook: short tiles, built from the game's numbers.
test('book: four pages, tabs with an icon each', async () => {
  expect(RULE_BOOK.map(p => p.title)).toEqual(['Spells', 'Clashes', 'Avatar', 'Chaos'])
  for (const p of RULE_BOOK) expect(p.icon.length > 0).toBe(true)
})

test('book: short, never a wall of text', async () => {
  for (const p of RULE_BOOK) {
    if (p.intro) expect(p.intro.length <= 72).toBe(true)
    for (const i of p.items) {
      expect(i.name.length <= 20).toBe(true)
      expect(i.text.length <= 56).toBe(true)
    }
  }
})

test('book: every card, its cost and cooldown from the game', async () => {
  const spells = RULE_BOOK.find(p => p.title === 'Spells')!
  expect(spells.items.map(i => i.card)).toEqual(RULE_CARDS)
  for (const i of spells.items) expect(i.cost).toBe(COST[i.card!])
  const cd = (a: string) => spells.items.find(i => i.card === a)!.cooldown
  expect(cd('shield')).toBe(SHIELD_COOLDOWN)
  expect(cd('drain')).toBe(DRAIN_COOLDOWN)
  expect(cd('heal')).toBe(HEAL_COOLDOWN)
  expect(cd('avatar')).toBe(AVATAR_COOLDOWN)
  expect(cd('fire')).toBe(undefined)
})

test('book: the clashes page has the wheel, chaos every event in its look', async () => {
  expect(RULE_BOOK.find(p => p.title === 'Clashes')!.art).toBe('wheel')
  const chaos = RULE_BOOK.find(p => p.title === 'Chaos')!
  expect(chaos.items.map(i => i.icon)).toEqual(CHAOS_EVENTS.map(e => CHAOS_LOOK[e].icon))
  expect(chaos.items.map(i => i.color)).toEqual(CHAOS_EVENTS.map(e => CHAOS_LOOK[e].color))
})

test('book: no pass, no chat', async () => {
  expect(JSON.stringify(RULE_BOOK)).not.toMatch(/\bpass\b|\bchat\b/i)
})
