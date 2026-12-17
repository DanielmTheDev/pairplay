/**
 * A name in two lines as even as can be, broken at the space nearest its middle;
 * a name of one word stays whole. For the names under the stage: when one wraps, both do.
 */
export function splitName(name: string): string[] {
  const s = name.trim().replace(/\s+/g, ' ')
  let best = -1
  for (let i = s.indexOf(' '); i !== -1; i = s.indexOf(' ', i + 1)) {
    if (best === -1 || Math.max(i, s.length - i - 1) < Math.max(best, s.length - best - 1)) best = i
  }
  return best === -1 ? [s] : [s.slice(0, best), s.slice(best + 1)]
}
