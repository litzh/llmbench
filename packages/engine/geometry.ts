import type { Grade } from './types.ts'
export type Vec = [number, number, number]
export const dirs: Record<string, Vec> = {
  R: [1, 0, 0],
  L: [-1, 0, 0],
  U: [0, 1, 0],
  D: [0, -1, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
}
export const plus = (p: Vec, q: Vec): Vec => [p[0] + q[0], p[1] + q[1], p[2] + q[2]]
export const mirror = (ps: Vec[]) => ps.map(([x, y, z]): Vec => [-x, y, z])
// Even permutations preserve orientation. An odd permutation needs an odd number of sign flips.
export const rotations = [
  [0, 1, 2],
  [1, 2, 0],
  [2, 0, 1],
  [0, 2, 1],
  [2, 1, 0],
  [1, 0, 2],
].flatMap(([i, j, k], index) =>
  [1, -1].flatMap((a) =>
    [1, -1].map((b) => (p: Vec): Vec => [a * p[i], b * p[j], (index < 3 ? 1 : -1) * a * b * p[k]]),
  ),
)
export function shape(ps: Vec[]) {
  return rotations
    .map((rotate) => {
      const points = ps.map(rotate)
      const min = [0, 1, 2].map((i) => Math.min(...points.map((p) => p[i])))
      return points
        .map((p) => p.map((n, i) => n - min[i]).join(','))
        .sort()
        .join(';')
    })
    .sort()[0]
}
function iou(target: Vec[], points: Vec[]) {
  // Each matching pair votes for exactly one translation.
  let best = 0
  for (const rotate of rotations) {
    const counts = new Map<string, number>()
    for (const p of points.map(rotate)) {
      for (const q of target) {
        const key = [p[0] - q[0], p[1] - q[1], p[2] - q[2]].join(',')
        const n = (counts.get(key) ?? 0) + 1
        counts.set(key, n)
        best = Math.max(best, n)
      }
    }
  }
  return best / (target.length + points.length - best)
}
export function parseVox(raw: string): Vec[] | 'syntax_error' | 'geometry_error' | 'ambiguous_answer' {
  if (raw.length > 32768) return 'syntax_error'
  if (raw.split('```').length > 3) return 'ambiguous_answer'
  const lines = raw
    .trim()
    .replace(/^```(?:voxlang|dsl|text|plain)?\s*\n([\s\S]*?)\n```$/i, '$1')
    .split(/\r?\n/)
  const points: Vec[] = [],
    marks = new Map<string, Vec>(),
    seen = new Set<string>()
  let p: Vec = [0, 0, 0]
  for (const line of lines) {
    const text = line.split('#')[0].trim()
    if (!text) continue
    const [verb, arg, ...rest] = text.split(/\s+/),
      cmd = verb.toUpperCase()
    if (!points.length) {
      if (cmd !== 'START' || arg) return 'syntax_error'
      points.push(p)
      seen.add(String(p))
      continue
    }
    if (!arg || rest.length) return 'syntax_error'
    if (cmd === 'GOTO' || cmd === 'MARK') {
      if (!/^[_\p{ID_Start}][_\p{ID_Continue}]*$/u.test(arg)) return 'syntax_error'
      if (cmd === 'GOTO') {
        if (!marks.has(arg)) return 'syntax_error'
        p = marks.get(arg)!
      } else {
        if (marks.has(arg)) return 'syntax_error'
        marks.set(arg, p)
      }
    } else {
      if (!Object.hasOwn(dirs, cmd) || !/^[1-9]\d{0,2}$/.test(arg) || +arg + points.length > 256)
        return 'syntax_error'
      for (let n = 0; n < +arg; n++) {
        p = plus(p, dirs[cmd])
        if (seen.has(String(p))) return 'geometry_error'
        seen.add(String(p))
        points.push(p)
      }
    }
  }
  return points.length ? points : 'syntax_error'
}
export function reconstruct(target: Vec[], response: string): Grade {
  const points = parseVox(response)
  if (typeof points === 'string') return { status: points, valid: false, correct: false }
  const fit = iou(target, points),
    reflected = iou(mirror(target), points)
  return {
    status: fit === 1 ? 'exact_match' : reflected === 1 ? 'mirror_error' : 'structural_mismatch',
    correct: fit === 1,
    valid: true,
    iou: fit,
    mirror_iou: reflected,
  }
}
