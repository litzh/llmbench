import {
  bots,
  replay,
  type Match,
  type Moment,
  type Bot,
} from '../../../../packages/engine/switchrun/duel/battle.ts'
import { arenas } from '../../../../packages/engine/switchrun/duel/maps.ts'
import { FPS } from '../../../../packages/engine/switchrun/game.ts'
import type { Race } from './Stage'

export const label = { Challenger: '参测', Racer: '竞速', Saboteur: '干扰', Tactician: '预判' }
export const tactics = {
  Racer: '只规划自己的最快路线。机关变化后，按当前地形重新计算下一段动作。',
  Saboteur: '预测对手的竞速路线，优先寻找能让对手失去支撑或被夹住的开关。',
  Tactician: '同时推演对手冲刺和抢开关两种走法，优先选择在不利情况下也能前进的路线。',
}
export const number = (n: number) => String(n).padStart(2, '0')
export const clock = (frame: number) =>
  number(Math.floor(frame / FPS / 60)) + ':' + ((frame / FPS) % 60).toFixed(2).padStart(5, '0')
export function decode(matches: Match[]) {
  return matches.map((m) =>
    replay(
      arenas.find((a) => a.id === m.map)!,
      m,
    ),
  )
}
export const winner = (race: Race) =>
  race.end.result === 0 || race.end.result === 1 ? race.match.bots[race.end.result] : null
export function standings(games: Race[]) {
  return bots
    .map((bot) => {
      const played = games.filter((r) => r.match.bots.includes(bot))
      const wins = played.filter((r) => winner(r) === bot).length
      const draws = played.filter((r) => !winner(r)).length
      return {
        bot,
        played,
        wins,
        draws,
        losses: played.length - wins - draws,
        points: wins * 3 + draws,
      }
    })
    .sort((a, b) => b.points - a.points || b.wins - a.wins)
}
export function versus(games: Race[], a: Bot, b: Bot) {
  const pair = games.filter((r) => r.match.bots.includes(a) && r.match.bots.includes(b))
  const won = pair.filter((r) => winner(r) === a).length
  const lost = pair.filter((r) => winner(r) === b).length
  return [won, pair.length - won - lost, lost].join(' / ')
}

const causes: Record<string, string> = {
  pit: '落坑',
  spikes: '碰到尖刺',
  crushed: '被砖块夹住',
  enemy: '撞上巡逻怪',
}
export function describe(race: Race, e: Moment) {
  if (e.kind === 'draw')
    return race.end.players.every((p) => p.status === 'won') ? '同时抵达 · 平局' : '时间耗尽 · 平局'
  const who = e.side === 'both' ? '双方' : race.match.bots[e.side]
  const s = race.history[e.frame]
  switch (e.kind) {
    case 'switch':
      return who + ' 触发' + ['红', '蓝', '黄'][e.channel!] + '色开关'
    case 'finish':
      return who + ' 率先抵达终点'
    case 'death':
      return who + ' ' + causes[s.players[e.side as 0 | 1].status]
    case 'return':
      return who + ' 在起点复活'
  }
}
