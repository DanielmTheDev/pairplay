// The game's name as pixel art: gilded block letters with a molten extrusion, an ink
// outline, a glint that sweeps through and sparks that twinkle.

/** Seven-row block letters, two pixels thick. */
const LETTERS: Record<string, string[]> = {
  W: ['XX...XX', 'XX...XX', 'XX...XX', 'XX.X.XX', 'XXXXXXX', 'XXX.XXX', 'XX...XX'],
  I: ['XXXX', '.XX.', '.XX.', '.XX.', '.XX.', '.XX.', 'XXXX'],
  Z: ['XXXXXX', '....XX', '...XX.', '..XX..', '.XX...', 'XX....', 'XXXXXX'],
  A: ['.XXXX.', 'XX..XX', 'XX..XX', 'XXXXXX', 'XX..XX', 'XX..XX', 'XX..XX'],
  R: ['XXXXX.', 'XX..XX', 'XX..XX', 'XXXXX.', 'XX.XX.', 'XX..XX', 'XX..XX'],
  D: ['XXXXX.', 'XX..XX', 'XX..XX', 'XX..XX', 'XX..XX', 'XX..XX', 'XXXXX.'],
  U: ['XX..XX', 'XX..XX', 'XX..XX', 'XX..XX', 'XX..XX', 'XX..XX', '.XXXX.'],
  E: ['XXXXXX', 'XX....', 'XX....', 'XXXXX.', 'XX....', 'XX....', 'XXXXXX'],
  L: ['XX....', 'XX....', 'XX....', 'XX....', 'XX....', 'XX....', 'XXXXXX'],
}

const TEXT = 'WIZARD DUEL'
const ROWS = 7
const GAP = 1
const SPACE = 4
/** Room around the letters for the outline, the extrusion, the glow and the sparks. */
const PAD_X = 7
const PAD_TOP = 4
const PAD_BOTTOM = 5
const EXTRUDE = 2

export const TITLE_INK = {
  /** Top to bottom, light to deep: one per letter row. */
  gold: [0xfff7d0, 0xffe680, 0xffd34d, 0xffbf2e, 0xf5a020, 0xe08518, 0xc76a12],
  extrude: 0x8a3b0c,
  extrudeDeep: 0x5a2208,
  outline: 0x24103f,
  glint: 0xffffff,
  spark: 0xffe680,
  sparkCore: 0xffffff,
}

const textWidth = [...TEXT].reduce((w, ch, i) => w + (ch === ' ' ? SPACE : LETTERS[ch]![0]!.length) + (i ? GAP : 0), 0)
export const TITLE_COLS = textWidth + PAD_X * 2
const HEIGHT = PAD_TOP + ROWS + EXTRUDE + PAD_BOTTOM

/** Which pixels are letter, and in which row of the letter. */
const LETTER_ROW = (() => {
  const rows = new Int8Array(TITLE_COLS * HEIGHT).fill(-1)
  let x = PAD_X
  for (const ch of TEXT) {
    if (ch === ' ') {
      x += SPACE + GAP
      continue
    }
    const g = LETTERS[ch]!
    g.forEach((row, y) => [...row].forEach((c, i) => c === 'X' && (rows[(PAD_TOP + y) * TITLE_COLS + x + i] = y)))
    x += g[0]!.length + GAP
  }
  return rows
})()

/** Where sparks may flash: just outside the letters, spread along the title. */
const SPARKS = [
  { x: 3, y: 4, phase: 0 },
  { x: Math.round(TITLE_COLS * 0.27), y: 1, phase: 700 },
  { x: Math.round(TITLE_COLS * 0.55), y: HEIGHT - 2, phase: 1400 },
  { x: Math.round(TITLE_COLS * 0.78), y: 1, phase: 350 },
  { x: TITLE_COLS - 4, y: HEIGHT - 5, phase: 1050 },
]
const SPARK_MS = 2100
const GLINT_MS = 3600

/** The title at `now` (ms): TITLE_COLS wide, 0 where the page shows through. */
export function drawTitle(now: number): Uint32Array {
  const W = TITLE_COLS
  const px = new Uint32Array(W * HEIGHT)
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < HEIGHT ? LETTER_ROW[y * W + x]! : -1)
  const solid = (x: number, y: number) => at(x, y) >= 0 || (at(x, y - 1) >= 0 || at(x, y - 2) >= 0)
  // The glint: a slanted band of light crossing left to right, then a pause.
  const sweep = ((now % GLINT_MS) / GLINT_MS) * (W + 40) - 20
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < W; x++) {
      const row = at(x, y)
      const i = y * W + x
      if (row >= 0) {
        const band = x + (ROWS - row) * 0.6 - sweep
        px[i] = band > -1.2 && band < 1.2 ? TITLE_INK.glint : band > -2.5 && band < 2.5 ? TITLE_INK.gold[0]! : TITLE_INK.gold[row]!
      } else if (at(x, y - 1) >= 0 || at(x, y - 2) >= 0) {
        // The extrusion under each letter: molten, darker the deeper.
        px[i] = at(x, y - 1) >= 0 ? TITLE_INK.extrude : TITLE_INK.extrudeDeep
      }
    }
  }
  // Ink round everything solid.
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < W; x++) {
      if (px[y * W + x]) continue
      let near = false
      for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) near = solid(x + dx, y + dy)
      if (near) px[y * W + x] = TITLE_INK.outline
    }
  // Sparks: a four-pointed star that grows and fades.
  for (const s of SPARKS) {
    const k = ((now + s.phase) % SPARK_MS) / SPARK_MS
    const size = k < 0.12 ? 0 : k < 0.24 ? 1 : k < 0.36 ? 2 : k < 0.48 ? 1 : 0
    if (!size) continue
    const put = (x: number, y: number, c: number) => x >= 0 && y >= 0 && x < W && y < HEIGHT && !(LETTER_ROW[y * W + x]! >= 0) && (px[y * W + x] = c)
    put(s.x, s.y, TITLE_INK.sparkCore)
    for (let d = 1; d <= size; d++) for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]] as const) put(s.x + dx, s.y + dy, TITLE_INK.spark)
  }
  return px
}
