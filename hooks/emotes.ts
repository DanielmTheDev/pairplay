// Emotes: a wizard says something without a word. Pure: names, looks, timings.
// Never part of the duel: they fly past the referee and change nothing.

export const EMOTES = ['rude', 'laugh', 'gg', 'taunt', 'bored', 'love', 'bring', 'sad', 'dance', 'sideeye'] as const
export type Emote = (typeof EMOTES)[number]

/** The menu's label and emoji; the stage draws its own pixel bubble (scene.ts). */
export const EMOTE_INFO: Record<Emote, { label: string; emoji: string }> = {
  rude: { label: 'rude', emoji: '🖕' },
  laugh: { label: 'laugh', emoji: '😂' },
  gg: { label: 'good game', emoji: '👏' },
  taunt: { label: 'too easy', emoji: '😏' },
  bored: { label: 'bored', emoji: '💤' },
  love: { label: 'respect', emoji: '❤️' },
  bring: { label: 'bring it on', emoji: '👊' },
  sad: { label: 'sad', emoji: '😢' },
  dance: { label: 'victory dance', emoji: '🕺' },
  sideeye: { label: 'side eye', emoji: '👀' },
}

/** How long one plays on the stage. */
export const EMOTE_MS = 2600
/** The least time between two from the same wizard. */
export const EMOTE_GAP_MS = 1200

export function isEmote(raw: unknown): raw is Emote {
  return typeof raw === 'string' && (EMOTES as readonly string[]).includes(raw)
}
