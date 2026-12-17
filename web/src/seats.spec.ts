import { expect, test } from 'vitest'

import { SEAT_STALE_MS, claimSeat, heldBy, holdSeat, releaseSeat } from './seats'

function memory() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}
let n = 0
const fresh = () => `new${++n}`

test('a room this browser never sat in: a fresh seat', () => {
  expect(claimSeat(memory(), 'ABCD-EFGH', fresh, 0)).toMatch(/^new/)
})

test('back in a room after the tab that held the seat closed: the same seat', () => {
  const s = memory()
  holdSeat(s, 'ABCD-EFGH', 'mine', 1000)
  expect(claimSeat(s, 'ABCD-EFGH', fresh, 1000 + SEAT_STALE_MS + 1)).toBe('mine')
  // Released on the way out: at once.
  holdSeat(s, 'WXYZ-2345', 'other', 5000)
  releaseSeat(s, 'WXYZ-2345', 'other')
  expect(claimSeat(s, 'WXYZ-2345', fresh, 5001)).toBe('other')
})

test('another tab still holds it: a seat of my own, so two tabs can play each other', () => {
  const s = memory()
  holdSeat(s, 'ABCD-EFGH', 'tab1', 1000)
  expect(claimSeat(s, 'ABCD-EFGH', fresh, 1000 + SEAT_STALE_MS - 1)).not.toBe('tab1')
})

test('rooms do not mix, and a broken store is no seat', () => {
  const s = memory()
  holdSeat(s, 'ABCD-EFGH', 'mine', 0)
  expect(claimSeat(s, 'JKLM-NPQR', fresh, 99_999)).not.toBe('mine')
  s.setItem('wizard-duel.seats', '{nope')
  expect(claimSeat(s, 'ABCD-EFGH', fresh, 99_999)).toMatch(/^new/)
})

test('releasing a seat someone else now holds leaves it be', () => {
  const s = memory()
  holdSeat(s, 'ABCD-EFGH', 'tab2', 1000)
  releaseSeat(s, 'ABCD-EFGH', 'tab1')
  expect(claimSeat(s, 'ABCD-EFGH', fresh, 1001)).not.toBe('tab2')
})

test('heldBy: the seat an open tab keeps fresh, else none', () => {
  const s = memory()
  expect(heldBy(s, 'ABCD-EFGH', 0)).toBeNull()
  holdSeat(s, 'ABCD-EFGH', 'tab1', 1000)
  expect(heldBy(s, 'ABCD-EFGH', 2000)).toBe('tab1')
  expect(heldBy(s, 'ABCD-EFGH', 1000 + SEAT_STALE_MS + 1)).toBeNull()
})
