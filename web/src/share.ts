// Sending the invite: the phone's share sheet where there is one, else the clipboard.

export type ShareNav = {
  share?: (data: ShareData) => Promise<void>
  clipboard?: { writeText: (text: string) => Promise<void> }
}

export type Shared = 'shared' | 'copied' | 'cancelled' | 'failed'

export async function shareInvite(nav: ShareNav, url: string): Promise<Shared> {
  if (nav.share) {
    try {
      await nav.share({ title: 'pairplay · mana duel', text: 'Duel me in pairplay!', url })
      return 'shared'
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return 'cancelled'
    }
  }
  try {
    await nav.clipboard!.writeText(url)
    return 'copied'
  } catch {
    return 'failed'
  }
}
