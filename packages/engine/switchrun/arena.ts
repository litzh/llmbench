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
  if (games.length !== baselineIds.length) throw new Error('需要三个内置求解器的成绩')
  const defeated = games.filter((g) => g.status === 'unsolved' || g.status === 'timeout').length
  return { defeated, targetMet: defeated >= 2 }
}

export type Card = { id: string; map: Level; author: Replay }

export function makeCard(id: string, level: Level, solution: unknown): Card {
  const { map, proof } = certify(level, solution)
  return { id, map: solverMap(map), author: proof }
}

// Relabel whole channels in order of first appearance, preserving which switches
// drive which bricks. Each orientation must choose its own first appearance.
function channels(rows: string[]) {
  const groups = ['123', 'RBY', 'rby']
  const seen = new Map<number, number>()
  return rows.join('/').replace(/[123RBYrby]/g, (tile) => {
    const group = groups.find((g) => g.includes(tile))!
    const color = group.indexOf(tile)
    if (!seen.has(color)) seen.set(color, seen.size)
    return group[seen.get(color)!]
  })
}

// Encode vertical anchors before cropping or reflecting. Unspecified motion is horizontal.
export function layoutKey(map: Level) {
  const rows = map.rows.slice()
  for (const { x, y, axis } of map.motion ?? []) {
    if (axis !== 'y') continue
    const row = rows[y]
    rows[y] = row.slice(0, x) + (row[x] === '<' ? '[' : ']') + row.slice(x + 1)
  }
  while (rows.length && /^\.+$/.test(rows[0])) rows.shift()
  while (rows.length && /^\.+$/.test(rows.at(-1)!)) rows.pop()
  const left = Math.min(...rows.map((r) => r.match(/^\.*/)![0].length))
  const right = Math.min(...rows.map((r) => r.match(/\.*$/)![0].length))
  const trimmed = rows.map((r) => r.slice(left, r.length - right))
  const mirror = trimmed.map((r) => r.split('').reverse().join(''))
  return [channels(trimmed), channels(mirror)].sort()[0]
}

export function pace(reference: number, frames: number) {
  return Math.min(120, (100 * reference) / frames)
}
