// The keyboard: which key does what in the room. Pure, so the page only obeys.

import type { Action } from '../../types'
import { EMOTES, type Emote } from '../../hooks/emotes'

export const CARD_KEYS: { action: Action; key: string }[] = [
  { action: 'fire', key: '1' },
  { action: 'water', key: '2' },
  { action: 'nature', key: '3' },
  { action: 'drain', key: 'd' },
  { action: 'charge', key: 'c' },
  { action: 'shield', key: 's' },
  { action: 'heal', key: 'h' },
  { action: 'avatar', key: 'a' },
]

export const CHAT_KEY = 'm'
export const LEAVE_KEY = 'l'
export const EMOTE_KEY = 'e'
export const WIZARD_KEY = 'w'

export type Command =
  | { kind: 'cast'; action: Action }
  | { kind: 'pass' }
  | { kind: 'rematch' }
  | { kind: 'rules' }
  | { kind: 'page'; page: number }
  | { kind: 'chat' }
  | { kind: 'leave' }
  | { kind: 'restart' }
  | { kind: 'emotes' }
  | { kind: 'wizard' }
  | { kind: 'emote'; emote: Emote }

/**
 * `rules`: the rulebook is open; `over`: the duel has a winner; `restartAsked`: the other player asked to restart;
 * `emotes`: the emote menu is open, and takes the digits.
 */
export function shortcut(key: string, s: { rules: boolean; over: boolean; pages?: number; restartAsked?: boolean; emotes?: boolean }): Command | null {
  if (s.emotes) {
    if (key === 'Escape' || key.toLowerCase() === EMOTE_KEY) return { kind: 'emotes' }
    const e = /^[1-9]$/.test(key) ? EMOTES[Number(key) - 1] : undefined
    return e ? { kind: 'emote', emote: e } : null
  }
  if (key === 'Enter') return { kind: 'chat' }
  const k = key.toLowerCase()
  if (k === CHAT_KEY) return { kind: 'chat' }
  if (k === LEAVE_KEY) return { kind: 'leave' }
  if (k === 'n' || (k === 'y' && s.restartAsked)) return { kind: 'restart' }
  if (k === 'b') return { kind: 'rules' }
  if (k === WIZARD_KEY) return { kind: 'wizard' }
  if (k === EMOTE_KEY) return { kind: 'emotes' }
  if (s.rules) return /^[1-9]$/.test(k) && Number(k) <= (s.pages ?? 9) ? { kind: 'page', page: Number(k) - 1 } : null
  if (k === 'r') return s.over ? { kind: 'rematch' } : null
  if (k === 'p') return { kind: 'pass' }
  const card = CARD_KEYS.find(c => c.key === k)
  return card ? { kind: 'cast', action: card.action } : null
}
