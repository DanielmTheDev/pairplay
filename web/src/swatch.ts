import { headShade } from '../../hooks/scene'

/** A picker swatch's CSS colour: the head is drawn a shade darker than its colour, so its swatch is too. */
export function swatchHex(key: 'coat' | 'head', c: number): string {
  return `#${(key === 'head' ? headShade(c) : c).toString(16).padStart(6, '0')}`
}
