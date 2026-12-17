import { expect, test } from 'vitest'
import { headShade } from '../../hooks/scene'
import { swatchHex } from './swatch'

test('a head swatch shows the darker shade the head is drawn in, a coat swatch its own colour', () => {
  expect(swatchHex('coat', 0x3050c0)).toBe('#3050c0')
  expect(swatchHex('head', 0x3050c0)).toBe(`#${headShade(0x3050c0).toString(16).padStart(6, '0')}`)
  expect(swatchHex('head', 0x3050c0)).not.toBe('#3050c0')
})
