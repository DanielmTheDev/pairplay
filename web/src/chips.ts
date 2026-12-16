// What locks a wizard's moves, as small chips beside their mana: an icon, the
// rounds left, the action's colour. Pure: html strings for the players panel.

import type { Player } from '../../types'
import { ACTION_COLOR } from '../../hooks/rules'
import { esc } from './log'

const rounds = (n: number) => `${n} round${n === 1 ? '' : 's'}`

function chip(kind: 'cd' | 'live', icon: string, n: number, color: string, title: string) {
  return `<span class="chip ${kind}" style="--c:${color}" title="${esc(title)}"><i>${icon}</i>${n}</span>`
}

export function cooldownChips(p: Player): string {
  const cd = (n: number, icon: string, action: 'shield' | 'drain' | 'heal' | 'avatar') =>
    n > 0 ? [chip('cd', icon, n, ACTION_COLOR[action], `${action} back in ${rounds(n)}`)] : []
  return [
    ...(p.avatarRounds > 0 ? [chip('live', '✦', p.avatarRounds, ACTION_COLOR.avatar, `Avatar State: ${rounds(p.avatarRounds)} left`)] : []),
    ...cd(p.shieldCooldown, '🛡', 'shield'),
    ...cd(p.drainCooldown, '🔮', 'drain'),
    ...cd(p.healCooldown, '✚', 'heal'),
    ...cd(p.avatarCooldown, '✦', 'avatar'),
  ].join('')
}
