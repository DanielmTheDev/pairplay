import { describe, expect, it } from 'vitest'
import { shareInvite } from './share'

const url = 'https://x.test/#ABCD-EFGH'

describe('shareInvite', () => {
  it('opens the share sheet when the browser has one', async () => {
    const sent: unknown[] = []
    const nav = { share: async (d: ShareData) => void sent.push(d), clipboard: { writeText: async () => {} } }
    expect(await shareInvite(nav, url)).toBe('shared')
    expect(sent).toEqual([{ title: 'pairplay · mana duel', text: 'Duel me in pairplay!', url }])
  })
  it('copies the link when there is no share sheet', async () => {
    const copied: string[] = []
    expect(await shareInvite({ clipboard: { writeText: async (t: string) => void copied.push(t) } }, url)).toBe('copied')
    expect(copied).toEqual([url])
  })
  it('does nothing more when the player closes the share sheet', async () => {
    const abort = Object.assign(new Error('closed'), { name: 'AbortError' })
    const nav = { share: async () => Promise.reject(abort), clipboard: { writeText: async () => {} } }
    expect(await shareInvite(nav, url)).toBe('cancelled')
  })
  it('falls back to copying when sharing fails', async () => {
    const copied: string[] = []
    const nav = { share: async () => Promise.reject(new Error('nope')), clipboard: { writeText: async (t: string) => void copied.push(t) } }
    expect(await shareInvite(nav, url)).toBe('copied')
    expect(copied).toEqual([url])
  })
  it('says so when neither works', async () => {
    expect(await shareInvite({ clipboard: { writeText: async () => Promise.reject(new Error('denied')) } }, url)).toBe('failed')
  })
})
