// The scene draws Uint32Array pixels as 0xRRGGBB; 0 (nothing) and 1 << 24 (the
// terminal's default) show the page behind, so both turn transparent.

const DEFAULT = 0x01000000

export function toRGBA(px: Uint32Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(px.length * 4)
  px.forEach((c, i) => {
    if (c === 0 || c === DEFAULT) return
    out.set([(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff, 255], i * 4)
  })
  return out
}

/** Paints `px` (width × its height) onto the canvas, resizing it to fit. */
export function blit(canvas: HTMLCanvasElement, px: Uint32Array, width: number) {
  const height = px.length / width
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  canvas.getContext('2d')!.putImageData(new ImageData(toRGBA(px), width, height), 0, 0)
}
