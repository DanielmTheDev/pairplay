import { expect, test } from 'vitest'

import type { Player } from '../../types'
import { cooldownChips } from './chips'

const P = (over: Partial<Player> = {}): Player => ({
  name: 'bob',
  life: 3,
  mana: 1,
  picked: false,
  shieldCooldown: 0,
  drainCooldown: 0,
  healCooldown: 0,
  avatarRounds: 0,
  avatarCooldown: 0,
  ...over,
})

test('no cooldowns, no chips', () => {
  expect(cooldownChips(P())).toBe('')
})

test('each cooldown is a chip: icon, rounds left, the action colour, a title that reads alone', () => {
  const html = cooldownChips(P({ shieldCooldown: 3, drainCooldown: 1 }))
  expect(html).toContain('class="chip cd"')
  expect(html).toContain('🛡')
  expect(html).toMatch(/🛡<\/i>3</)
  expect(html).toContain('title="shield back in 3 rounds"')
  expect(html).toContain('title="drain back in 1 round"')
  expect(html).toContain('#8ad8ff')
})

test('the Avatar State while it holds is its own glowing chip', () => {
  const html = cooldownChips(P({ avatarRounds: 2 }))
  expect(html).toContain('class="chip live"')
  expect(html).toContain('title="Avatar State: 2 rounds left"')
})

test('avatar cooldown: its own sign, a resting moon, not the ✦ of the Avatar State itself', () => {
  const html = cooldownChips(P({ avatarCooldown: 2 }))
  expect(html).toContain('🌙')
  expect(html).not.toContain('✦')
})
