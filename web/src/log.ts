// The log, as the page draws it: one tagged row per entry, rounds laid out as
// picks, hit and life left, so a glance tells what happened. Pure: html strings.

import { CHAOS_LOOK, ACTION_COLOR } from '../../hooks/rules'
import type { Entry } from './link'

export const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

const LIFE = '#e8334a'
const MANA = '#3de0f0'

function row(kind: string, tag: string, body: string, style = '') {
  return `<div class="entry ${kind}"><span class="tag"${style ? ` style="${style}"` : ''}>${tag}</span><span class="body">${body}</span></div>`
}

export function entryHtml(e: Entry, me: string): string {
  // Coloured by seat, as in the players panel: host first.
  const seats = e.round?.life.map(l => l.id) ?? []
  const name = (id: string, n: string) => `<b class="seat${Math.max(0, seats.indexOf(id))}">${esc(id === me ? `${n} (you)` : n)}</b>`
  switch (e.kind) {
    case 'round': {
      const r = e.round
      if (!r) return row('round', '⚔', esc(e.text))
      const picks = r.picks.map(p => `${name(p.id, p.name)} <span style="color:${ACTION_COLOR[p.action]}">${esc(p.action)}</span>`).join(' <span class="dim">vs</span> ')
      const what = [
        ...(r.hit ? [`${name(r.hit.id, r.hit.name)} <span style="color:${LIFE}">−${r.hit.dmg} ♥</span>${r.hit.stole ? ` <span style="color:${MANA}">1 mana stolen</span>` : ''}`] : []),
        ...r.heals.map(h => `${name(h.id, h.name)} <span class="heal">+${h.n} ♥</span>`),
      ]
      const life = r.life.map(l => `${esc(l.name)} <span style="color:${LIFE}">♥${l.life}</span>`).join(' · ')
      return row(
        'round',
        `R${r.n}`,
        `<span class="casts">${picks}</span><span class="arrow">→</span><span class="what">${what.length ? what.join(', ') : '<span class="dim">no damage</span>'}</span><span class="life dim">${life}</span>`,
      )
    }
    case 'over':
      return row('over', '🏆', esc(e.text))
    case 'chaos': {
      const look = e.chaos ? CHAOS_LOOK[e.chaos] : undefined
      return row('chaos', look?.icon ?? '✦', esc(e.text), look ? `color:${look.color}` : '')
    }
    case 'chat':
      return row('chat', '💬', `<b>${esc(e.who)}</b> ${esc(e.text)}`)
    default:
      return row('info', '·', `${esc(e.who)} ${esc(e.text)}`)
  }
}
