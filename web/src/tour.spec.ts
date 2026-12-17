import { expect, test } from 'vitest'

import { ACTIONS, AVATAR_NEEDS, AVATAR_ROUNDS, CHAOS_FROM, DRAIN_COOLDOWN, MAX_MANA, SHIELD_COOLDOWN, START_LIFE } from '../../hooks/game'
import { TOUR_STEPS, noteVisit, tourDone, tourDue } from './tour'

function memory(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

test('a new browser has the tour due; one that visited before does not', () => {
  const fresh = memory()
  noteVisit(fresh, true)
  expect(tourDue(fresh)).toBe(true)
  const known = memory()
  noteVisit(known, false)
  expect(tourDue(known)).toBe(false)
})

test('done stays done: later visits never bring it back by themselves', () => {
  const s = memory()
  noteVisit(s, true)
  tourDone(s)
  expect(tourDue(s)).toBe(false)
  noteVisit(s, true)
  expect(tourDue(s)).toBe(false)
})

test('a due tour stays due until it is done or skipped', () => {
  const s = memory()
  noteVisit(s, true)
  noteVisit(s, false)
  expect(tourDue(s)).toBe(true)
})

test('eleven steps; the Avatar and chaos each have their own', () => {
  expect(TOUR_STEPS).toHaveLength(11)
  const avatar = TOUR_STEPS.findIndex(s => /Avatar/.test(s.title))
  const chaos = TOUR_STEPS.findIndex(s => s.chaos)
  expect(avatar).toBeGreaterThan(-1)
  expect(chaos).toBeGreaterThan(-1)
  expect(avatar).not.toBe(chaos)
  expect(TOUR_STEPS[chaos]!.text).not.toMatch(/Avatar/)
})

test("the numbers come from the game's own rules", () => {
  const all = TOUR_STEPS.map(s => s.text).join('\n')
  expect(all).toContain(`from ${START_LIFE} ♥ to 0`)
  expect(all).toContain(`can hold ${MAX_MANA}`)
  expect(TOUR_STEPS.find(s => s.title === 'Wards and healing')!.text).toContain(`needs ${SHIELD_COOLDOWN} rounds to recover`)
  expect(TOUR_STEPS.find(s => s.title === 'Drain')!.text).toContain(`needs ${DRAIN_COOLDOWN} rounds to recover`)
  expect(TOUR_STEPS.find(s => /Avatar/.test(s.title))!.text).toContain(`For ${AVATAR_ROUNDS} rounds`)
  expect(TOUR_STEPS.find(s => /Avatar/.test(s.title))!.text).toContain(`all ${AVATAR_NEEDS} crystals`)
  expect(TOUR_STEPS.find(s => s.chaos)!.text).toContain(`From round ${CHAOS_FROM}`)
})

test('every card step points at real cards', () => {
  for (const s of TOUR_STEPS) {
    if (s.target.kind !== 'cards' || !s.target.actions) continue
    for (const a of s.target.actions) expect(ACTIONS).toContain(a)
  }
})

test('emotes have their own step, before the farewell: the button, its key, a sample on your wizard', () => {
  const i = TOUR_STEPS.findIndex(s => s.emote)
  expect(i).toBe(TOUR_STEPS.length - 2)
  expect(TOUR_STEPS[i]!.target).toEqual({ kind: 'emote' })
  expect(TOUR_STEPS[i]!.text).toMatch(/\(e\)/)
})

test('no step mentions the chat or passing', () => {
  for (const s of TOUR_STEPS) expect(`${s.title} ${s.text}`).not.toMatch(/\bchat|\bpass/i)
})
