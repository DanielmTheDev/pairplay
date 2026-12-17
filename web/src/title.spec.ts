import { expect, test } from 'vitest'
import { TITLE_COLS, TITLE_INK, drawTitle } from './title'

test('the title: violet pixel letters, outlined and extruded, on a see-through sky', () => {
  const px = drawTitle(0)
  expect(px.length % TITLE_COLS).toBe(0)
  const colours = new Set(px)
  expect(colours.has(0)).toBe(true)
  for (const c of [TITLE_INK.outline, TITLE_INK.extrude, ...TITLE_INK.face]) expect(colours.has(c)).toBe(true)
  expect(drawTitle(0)).toEqual(px)
})

test('the title: a glint runs through and sparks twinkle, so frames differ', () => {
  const frames = new Set([0, 400, 900, 1500, 2300].map(t => drawTitle(t).join()))
  expect(frames.size).toBeGreaterThan(3)
  expect([0, 400, 900, 1500, 2300].some(t => drawTitle(t).includes(TITLE_INK.glint))).toBe(true)
})
