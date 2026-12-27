import { baselineIds, challengeTarget, TIME_LIMIT } from './arena.ts'

export const LEAGUE = 'switchrun-league-1'
export type Pool = 'public' | 'private'
export type Entry = { id: string; pool: Pool }
export type Game = {
  status: 'ok' | 'unsolved' | 'timeout' | 'error' | 'invalid'
  elapsedMs: number
  points: number
}
export type Results = {
  protocol: typeof LEAGUE
  sandbox: 'local' | 'docker'
  timeoutMs: number
  solvers: Entry[]
  maps: (Entry & { games: Game[] })[]
}

export function validPublicId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(id) &&
    !/^(map|solver)-\d+$/i.test(id)
  )
}

// Reserve the numbered names even in a public-only batch. The same names
// identify private maps in the solver input, console and published matrix.
export function aliases(kind: 'map' | 'solver', entries: Entry[]): Entry[] {
  if (!Array.isArray(entries) || !entries.length) throw new Error('地图和求解器均不能为空')
  const seen = new Set<string>()
  let serial = 0
  return entries.map(({ id, pool }) => {
    if (pool === 'private') id = kind + '-' + String(++serial).padStart(3, '0')
    else if (pool !== 'public' || !validPublicId(id))
      throw new Error('公开编号无效或占用了保密编号')
    if (seen.has(id)) throw new Error('公开编号重复')
    seen.add(id)
    return { id, pool }
  })
}

function fields(value: unknown, ...names: string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== names.length ||
    names.some((name) => !Object.hasOwn(value, name))
  )
    throw new Error('请使用脱敏后的 results.json，字段缺失或包含额外信息')
}

// Published games contain neither replay nor frame count. Only the organizer
// can verify a replay. Both consumers recompute the standings from the cells.
export function parseResults(input: unknown): Results {
  fields(input, 'protocol', 'sandbox', 'timeoutMs', 'solvers', 'maps')
  const result = input as Results
  if (
    result.protocol !== LEAGUE ||
    (result.sandbox !== 'local' && result.sandbox !== 'docker') ||
    result.timeoutMs !== TIME_LIMIT
  )
    throw new Error('不兼容的 Switch · Run 对抗结果')
  const { maps, solvers } = result
  for (const kind of ['map', 'solver'] as const) {
    const entries = kind === 'map' ? maps : solvers
    if (!Array.isArray(entries)) throw new Error('地图和求解器应为数组')
    for (const entry of entries) {
      if (kind === 'map') fields(entry, 'id', 'pool', 'games')
      else fields(entry, 'id', 'pool')
    }
    const expected = aliases(kind, entries)
    for (const [i, entry] of entries.entries()) {
      if (entry.id !== expected[i].id) throw new Error('保密编号必须连续且已脱敏')
    }
  }
  for (const { games } of maps) {
    if (!Array.isArray(games) || games.length !== solvers.length)
      throw new Error('对局数量与求解器数量不符')
    for (const game of games) {
      fields(game, 'status', 'elapsedMs', 'points')
      const { status, elapsedMs, points } = game
      if (
        !Number.isSafeInteger(elapsedMs) ||
        elapsedMs < 0 ||
        !Number.isFinite(points) ||
        (status === 'ok'
          ? elapsedMs > TIME_LIMIT || points <= 0 || points > 120
          : !['unsolved', 'timeout', 'error', 'invalid'].includes(status) || points !== 0)
      )
        throw new Error('对局状态、时限或得分无效')
    }
  }
  return result
}

// Additional solvers can assess variety, but never change the three-baseline target.
export function designTargets(results: Results) {
  const indices = baselineIds.map((id) =>
    results.solvers.findIndex((s) => s.pool === 'public' && s.id === id),
  )
  if (indices.includes(-1)) return null
  return results.maps.map(({ games }) => challengeTarget(indices.map((i) => games[i])))
}

export function standings(results: Results, pool: Pool) {
  const maps = results.maps.filter((map) => map.pool === pool)
  if (!maps.length) return []
  return results.solvers
    .map((solver, index) => {
      const games = maps.map((map) => map.games[index])
      const solved = games.filter((game) => game.status === 'ok').length
      const score = games.reduce((sum, game) => sum + game.points, 0) / games.length
      return { solver, solved, total: games.length, score, games }
    })
    .sort((a, b) => b.solved - a.solved || b.score - a.score)
}
