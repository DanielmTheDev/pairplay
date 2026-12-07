import { expect, test } from 'vitest'

import { toRGBA } from './pixels'

test('colors become opaque RGBA, empty and default pixels transparent', () => {
  const out = toRGBA(new Uint32Array([0xff8000, 0, 0x01000000, 0x000001]))
  expect([...out]).toEqual([255, 128, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 255])
})
