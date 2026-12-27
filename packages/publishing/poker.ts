import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { zipSync } from 'fflate'
import { z } from 'zod'
import { ensure } from '@llmbench/common'
import { runId } from './run.ts'
import {
  parsePoker,
  summarizePoker,
  type PokerGame,
  type PokerSummary,
} from '@llmbench/engine/poker'
import { pokerReplay, verifyTrace } from 'poker-rogue-engine/replay/schema'
import { playerResources } from 'poker-rogue-engine/resources'

function read(file: string) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

export const pokerCatalogCounts = {
  hands: 12,
  blinds: 30,
  modifiers: 20,
  jokers: 150,
  consumables: 52,
  vouchers: 32,
  tags: 24,
  packs: 15,
} as const

// Only these public inputs travel to the model. Never package a directory tree.
export function pokerKit(
  folder = join(import.meta.dirname, '../../content/benchmarks/poker-rogue'),
) {
  const root = join(import.meta.dirname, '../../tools/poker-rogue/kit')
  const files: Record<string, Uint8Array> = {}
  const resources = playerResources()
  for (const name of [
    'prompt.md',
    'GUIDE.md',
    'RULES.md',
    'rules/scoring.md',
    'rules/economy.md',
    'rules/shop.md',
    'rules/interactions.md',
    'rules/jokers.md',
    'rules/items.md',
    'catalog.mjs',
    ...Object.keys(pokerCatalogCounts).map((name) => 'catalog/' + name + '.json'),
    'check.mjs',
    'test.mjs',
    'process.mjs',
    'examples/agent.json',
    'examples/main.mjs',
    'fixtures/scenes.json',
  ]) {
    if (Object.hasOwn(resources, name)) {
      files[name] = resources[name]
      continue
    }
    const path = join(name === 'prompt.md' ? folder : root, name)
    ensure(
      lstatSync(dirname(path)).isDirectory() && lstatSync(path).isFile(),
      '任务包仅允许普通文件 ' + name,
    )
    files[name] = readFileSync(path)
  }
  const ids = new Set<string>()
  for (const [group, count] of Object.entries(pokerCatalogCounts)) {
    const rows = z
      .array(
        z.object({
          id: z.string().min(1),
          type: z.string().min(1),
          effect: z.string().min(1),
        }),
      )
      .length(count)
      .parse(JSON.parse(new TextDecoder().decode(files['catalog/' + group + '.json'])))
    for (const row of rows) {
      ensure(!ids.has(row.id) && !/#\d+#/.test(row.effect), '图鉴 ID 重复或效果模板未填 ' + row.id)
      ids.add(row.id)
    }
  }
  return zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) })
}

export function compilePokerResults(folder: string, out: string, key: string) {
  runId.parse(key)
  ensure(key !== 'greedy' && key !== 'random', '实验 ID 不可与基线同名')
  const data = parsePoker(read(join(folder, 'results.json')))
  mkdirSync(join(out, 'results'), { recursive: true })
  writeFileSync(join(out, 'results', key + '.json'), JSON.stringify(data))
  const stats = summarizePoker(data)
  const src = join(folder, 'replays')
  if (!existsSync(src)) return stats
  const greedy = parsePoker(read(join(out, 'baselines', 'greedy.json')))
  const labels = compileReplays(src, join(out, 'replays', key), [
    { id: key, stats, games: data.games },
    { id: 'greedy', stats: summarizePoker(greedy), games: greedy.games },
  ])
  return { ...stats, labels }
}

export function compilePoker(folder: string, out: string) {
  const src = join(folder, 'baselines')
  writeFileSync(join(out, 'poker-rogue-task.zip'), pokerKit(folder))
  writeFileSync(join(out, 'protocol.md'), readFileSync(join(folder, 'protocol.md')))
  mkdirSync(join(out, 'baselines'), { recursive: true })
  const strategies = ['greedy', 'random'] as const
  const baselines = strategies.map((id) => {
    const data = parsePoker(read(join(src, id + '.json')))
    ensure(data.strategy === id, '基线策略标识不一致')
    writeFileSync(join(out, 'baselines', id + '.json'), JSON.stringify(data))
    return { id, stats: summarizePoker(data), games: data.games }
  })
  const labels = compileReplays(join(src, 'replays'), join(out, 'replays'), baselines)
  ensure(labels.TEST1234, '缺少开局对照回放')
  return {
    baselines: baselines.map(({ id, stats }) => ({ id, stats })),
    labels,
  }
}

type ReplaySide = { id: string; stats: PokerSummary; games: PokerGame[] }
function compileReplays(src: string, dest: string, sides: ReplaySide[]) {
  const highlights: { seed: string; label: string; priority: number }[] = []
  const model = sides[0].id !== 'greedy'
  mkdirSync(dest, { recursive: true })
  for (const file of readdirSync(src)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const data = pokerReplay.parse(read(join(src, file)))
    ensure(data.seed + '.json' === file, '回放文件名与种子不一致')
    const tags = []
    if (!model && data.seed === 'TEST1234') tags.push('相同起手')
    for (const { id, stats, games } of sides) {
      const trace = data.traces.find((t) => t.strategy === id)
      const game = games.find((g) => g.seed === data.seed)
      ensure(trace && game && isDeepStrictEqual(trace.game, game), '回放与逐局结果不符 ' + file)
      verifyTrace(trace, file)
      if (id !== 'greedy' && id !== 'random') {
        if (stats.bestHand === game.bestHandScore) tags.push('最高单手')
        if (game.status === 'win') tags.push('通关')
        else if (trace.frames.at(-1)?.blind === '首领关')
          tags.push('底注 ' + game.peakAnte + ' 首领失利')
      } else if (stats.bestHand === game.bestHandScore)
        tags.push((id === 'greedy' ? '贪心' : '随机') + '最高单手')
      if (id === 'greedy' && stats.peak === game.peakAnte) tags.push('贪心最远进度')
    }
    let priority = 0
    if (model) {
      const [player, greedy] = sides.map(({ id }) => data.traces.find((t) => t.strategy === id)!)
      if (greedy.game.peakAnte > player.game.peakAnte) tags.unshift('贪心领先')
      priority =
        player.game.bestHandScore === sides[0].stats.bestHand
          ? 10
          : player.game.status === 'win'
            ? 9
            : player.game.peakAnte
    }
    highlights.push({
      seed: data.seed,
      label: tags.join(' · ') || '典型对局',
      priority,
    })
    writeFileSync(join(dest, file), JSON.stringify(data))
  }
  ensure(highlights.length, '回放目录为空')
  highlights.sort((a, b) => b.priority - a.priority)
  return Object.fromEntries(highlights.map(({ seed, label }) => [seed, label]))
}
