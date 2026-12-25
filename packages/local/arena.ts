import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bots, sides, type Bot } from '@llmbench/engine/switchrun/duel/battle'
import { arenas } from '@llmbench/engine/switchrun/duel/maps'
import { check, play, type Stats } from '@llmbench/engine/switchrun/duel/service/runner'
import { task, rules, sdk, example, maxBytes } from '@llmbench/engine/switchrun/duel/service/sdk'
import { Problem, type Job, type Project, type Outcome } from '@llmbench/engine/project'

export type ArenaScore = {
  maps: string[]
  opponents: Bot[]
  seed: number
  decisionClock: 'cpu' | 'wall'
  wins: number
  draws: number
  losses: number
  points: number
  matches: (Stats & { id: string; replay: string })[]
}
function source(data: Buffer) {
  if (
    !data.length ||
    data.length > maxBytes ||
    !data.toString().trim() ||
    !Buffer.from(data.toString()).equals(data)
  )
    throw new Problem('需要 UTF-8 编码的策略源码，最大 512 KiB', data.length > maxBytes ? 413 : 400)
  return data.toString()
}
function plan(query: URLSearchParams) {
  const maps = arenas.filter((a) => !query.has('map') || query.get('map') === a.id)
  const opponents = bots.filter((b) => !query.has('opponent') || query.get('opponent') === b)
  const seed = Number(query.get('seed') ?? 0)
  if (!maps.length || !opponents.length || !Number.isInteger(seed) || seed < 0 || seed > 4294967295)
    throw new Problem('无效的地图、对手或种子')
  const total = maps.length * opponents.length * sides.length
  return {
    maps: maps.map((m) => m.id),
    opponents,
    seed,
    eligible: total === arenas.length * bots.length * sides.length && seed === 0,
    total,
    wins: 0,
    draws: 0,
    losses: 0,
    points: 0,
    matches: [],
    decisionClock: 'cpu' as const,
  }
}
type Series = ArenaScore & { total: number; testId: string; eligible?: boolean }
async function race(ctx: Job, data: Buffer, r: Series): Promise<Outcome> {
  const code = source(data)
  for (const map of arenas.filter((a) => r.maps.includes(a.id)))
    for (const opponent of r.opponents)
      for (const side of sides) {
        ctx.signal.throwIfAborted()
        try {
          const { match, stats } = await play(
            code,
            map,
            opponent,
            side,
            r.seed,
            ctx.signal,
            ctx.mode,
          )
          ctx.signal.throwIfAborted()
          const id = r.testId + '-' + (r.matches.length + 1)
          writeFileSync(join(ctx.work, id + '.json'), JSON.stringify({ arena: map, match }), {
            mode: 0o600,
          })
          r.matches.push({ ...stats, id, replay: '/replays/' + id })
          if (stats.result === 'win') r.wins++
          else if (stats.result === 'draw') r.draws++
          else r.losses++
          r.points = r.wins * 3 + r.draws
          ctx.progress(r.matches.length, r.total)
        } catch (e) {
          throw new Problem((e as Error).message, 422)
        }
      }
  return {
    summary: r.wins + ' 胜 ' + r.draws + ' 平 ' + r.losses + ' 负 · ' + r.points + ' 分',
    eligible: !!r.eligible,
  }
}
export const arenaProject: Project & { plan: typeof plan; race: typeof race } = {
  id: 'arena',
  title: 'SwitchRun Arena · 双人对战',
  filename: 'agent.ts',
  task: ({ base }) => task(base),
  plan,
  race,
  async route(ctx, method, path) {
    if (method !== 'GET') return
    if (path === '/sdk') return { body: sdk }
    if (path === '/rules') return { body: rules }
    if (path === '/example') return { body: example }
    if (path === '/maps') return { body: arenas }
    if (path === '/opponents') return { body: bots }
  },
  async check(ctx, data) {
    const code = source(data)
    try {
      return { ok: true, ...(await check(code, arenas[0], ctx.signal, ctx.mode)) }
    } catch (e) {
      throw new Problem((e as Error).message, 422)
    }
  },
  async test(ctx, data, query) {
    return race(ctx, data, { ...plan(query), testId: 'arena' })
  },
}
