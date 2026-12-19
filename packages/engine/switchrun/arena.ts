import type { Level } from './game.ts'
import type { Replay } from './judge.ts'
import { certify, solverMap } from './publish.ts'

export const TIME_LIMIT = 30_000
export const baselines = {
  sprint: '定向冲刺',
  beam: '距离束搜',
  explore: '多路探索',
}
export type Baseline = keyof typeof baselines
export const baselineIds = Object.keys(baselines) as Baseline[]

// Only the three built-in baselines measure the suggested design target.
export function challengeTarget(games: { status: string }[]) {
  if (games.length !== baselineIds.length) throw new Error('需要三项内置基准成绩')
  const defeated = games.filter((g) => g.status === 'unsolved' || g.status === 'timeout').length
  return { defeated, targetMet: defeated >= 2 }
}

export type Card = { id: string; map: Level; author: Replay }

export function makeCard(id: string, level: Level, solution: unknown): Card {
  const { map, proof } = certify(level, solution)
  return { id, map: solverMap(map), author: proof }
}

// Ignore the name, period, channel labels, empty margins and horizontal reflections.
export function layoutKey(map: Level) {
  const rows = map.rows.map((r) =>
    r.replace(/[123]/g, '1').replace(/[rby]/g, 'r').replace(/[RBY]/g, 'R'),
  )
  while (rows.length && /^\.+$/.test(rows[0])) rows.shift()
  while (rows.length && /^\.+$/.test(rows.at(-1)!)) rows.pop()
  const left = Math.min(...rows.map((r) => r.match(/^\.*/)![0].length))
  const right = Math.min(...rows.map((r) => r.match(/\.*$/)![0].length))
  const trimmed = rows.map((r) => r.slice(left, r.length - right))
  const mirror = trimmed.map((r) => r.split('').reverse().join('')).join('/')
  return [trimmed.join('/'), mirror].sort()[0]
}

export function pace(reference: number, frames: number) {
  return Math.min(120, (100 * reference) / frames)
}
