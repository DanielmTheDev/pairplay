import { expect, test } from 'vitest'

import { entryHtml } from './log'

const t = 0

test('a round shows its number, both picks in colour, the hit and life left', () => {
  const html = entryHtml(
    {
      t,
      who: '⚔',
      text: 'round 3: …',
      kind: 'round',
      round: {
        n: 3,
        picks: [
          { id: 'h', name: 'alice', action: 'fire' },
          { id: 'g', name: 'bob', action: 'charge' },
        ],
        hit: { id: 'g', name: 'bob', dmg: 2, stole: true },
        heals: [{ id: 'h', name: 'alice', n: 1 }],
        life: [
          { id: 'h', name: 'alice', life: 3 },
          { id: 'g', name: 'bob', life: 1 },
        ],
      },
    },
    'h',
  )
  expect(html).toContain('class="entry round"')
  expect(html).toContain('>R3<')
  expect(html).toMatch(/alice \(you\).*fire.*bob.*charge/)
  expect(html).toMatch(/bob.*−2 ♥/)
  expect(html).toContain('1 mana stolen')
  expect(html).toMatch(/alice.*\+1 ♥/)
  expect(html).not.toContain('♥3')
})

test('a round nobody lost says so', () => {
  const html = entryHtml(
    {
      t,
      who: '⚔',
      text: '',
      kind: 'round',
      round: { n: 1, picks: [], hit: null, heals: [], life: [] },
    },
    'h',
  )
  expect(html).toContain('no damage')
})

test('a win is its own line', () => {
  const html = entryHtml({ t, who: '⚔', text: 'alice wins!', kind: 'over' }, 'h')
  expect(html).toContain('class="entry over"')
  expect(html).toContain('🏆')
  expect(html).toContain('alice wins!')
})

test('chaos carries its icon and colour', () => {
  const html = entryHtml({ t, who: 'chaos', text: 'Blizzard: x', kind: 'chaos', chaos: 'blizzard' }, 'h')
  expect(html).toContain('class="entry chaos"')
  expect(html).toContain('❄')
  expect(html).toContain('#9fdcff')
})

test('chat is escaped and tagged', () => {
  const html = entryHtml({ t, who: 'bob', text: '<b>hi</b>', kind: 'chat' }, 'h')
  expect(html).toContain('class="entry chat"')
  expect(html).toContain('💬')
  expect(html).toContain('&#60;b&#62;hi')
  expect(html).not.toContain('<b>hi')
})

test('system lines are dim and tagged', () => {
  const html = entryHtml({ t, who: 'bob', text: 'joined', kind: 'info' }, 'h')
  expect(html).toContain('class="entry info"')
  expect(html).toContain('bob joined')
})
