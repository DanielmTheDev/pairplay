import { expect, test } from 'vitest'

import { shortcut } from './keys'

const base = { rules: false, over: false }

test('cards, pass and the rulebook', () => {
  expect(shortcut('1', base)).toEqual({ kind: 'cast', action: 'fire' })
  expect(shortcut('A', base)).toEqual({ kind: 'cast', action: 'avatar' })
  expect(shortcut('p', base)).toEqual({ kind: 'pass' })
  expect(shortcut('b', base)).toEqual({ kind: 'rules' })
})

test('rematch only once the duel is over', () => {
  expect(shortcut('r', base)).toBeNull()
  expect(shortcut('r', { ...base, over: true })).toEqual({ kind: 'rematch' })
})

test('the rulebook turns pages with digits instead of casting', () => {
  expect(shortcut('2', { ...base, rules: true })).toEqual({ kind: 'page', page: 1 })
  expect(shortcut('c', { ...base, rules: true })).toBeNull()
})

test('m or enter opens the chat, l leaves', () => {
  expect(shortcut('m', base)).toEqual({ kind: 'chat' })
  expect(shortcut('Enter', base)).toEqual({ kind: 'chat' })
  expect(shortcut('l', base)).toEqual({ kind: 'leave' })
  expect(shortcut('m', { ...base, rules: true })).toEqual({ kind: 'chat' })
})

test('n asks to restart, y agrees only when the other player asked', () => {
  expect(shortcut('n', base)).toEqual({ kind: 'restart' })
  expect(shortcut('y', base)).toBeNull()
  expect(shortcut('y', { ...base, restartAsked: true })).toEqual({ kind: 'restart' })
})

test('e opens the emotes, a digit sends one, e or esc closes', () => {
  expect(shortcut('e', base)).toEqual({ kind: 'emotes' })
  const open = { ...base, emotes: true }
  expect(shortcut('1', open)).toEqual({ kind: 'emote', emote: 'rude' })
  expect(shortcut('6', open)).toEqual({ kind: 'emote', emote: 'love' })
  expect(shortcut('7', open)).toEqual({ kind: 'emote', emote: 'bring' })
  expect(shortcut('8', open)).toEqual({ kind: 'emote', emote: 'sad' })
  expect(shortcut('9', open)).toBeNull()
  expect(shortcut('c', open)).toBeNull()
  expect(shortcut('e', open)).toEqual({ kind: 'emotes' })
  expect(shortcut('Escape', open)).toEqual({ kind: 'emotes' })
  expect(shortcut('Escape', base)).toBeNull()
})

test('w opens the wizard picker', () => {
  expect(shortcut('w', base)).toEqual({ kind: 'wizard' })
  expect(shortcut('W', { ...base, rules: true })).toEqual({ kind: 'wizard' })
})
