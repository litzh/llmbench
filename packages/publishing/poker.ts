import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { zipSync } from 'fflate'
import { z } from 'zod'
import { ensure } from '@llmbench/common'
import { runId } from './run.ts'
import {
  parsePoker,
  pokerApplied,
  pokerGame,
  pokerModifiers,
  summarizePoker,
  type PokerFrame,
  type PokerGame,
  type PokerReplayData,
  type PokerSummary,
} from '@llmbench/engine/poker'

const n = z.number().nonnegative()
const count = z.int().nonnegative()
const word = z
  .string()
  .max(100)
  .regex(/^(?:[\p{Script=Han}0-9 ·?]|DNA|X行星)*$/u)
const code = z
  .string()
  .max(40)
  .regex(/^[A-Z_]+$/)
const explanation = z
  .string()
  .min(1)
  .max(300)
  .regex(/^[\p{Script=Han}0-9AJQK ·。，、/+.×%()]+$/u)
const frame: z.ZodType<PokerFrame> = z
  .strictObject({
    ante: z.int().min(-1).max(8),
    round: count,
    phase: code,
    blind: word,
    score: n,
    target: n,
    money: z.number(),
    handsLeft: count,
    discardsLeft: count,
    hand: z.array(z.string().regex(/^(?:(?:[2-9AJQK]|10)[CDHS]|\?)$/)).max(52),
    handModifiers: z.array(pokerModifiers.nullable()).max(52),
    jokers: z.array(word.min(1)),
    jokerHints: z.array(explanation.nullable()).optional(),
    consumables: z.array(word.min(1)),
    used: z
      .strictObject({
        name: word.min(1),
        kind: z.enum(['塔罗牌', '星球牌', '幻灵牌']),
        source: z.enum(['库存', '卡包']),
        effect: word.min(1),
        applied: pokerApplied.optional(),
      })
      .optional(),
    action: code,
    selected: z.array(count),
    detail: z.union([
      word.min(1),
      z
        .string()
        .max(100)
        .regex(/^(?:选择|购买)(?:梅花|方块|红桃|黑桃) [AJQK](?: · \p{Script=Han}+)*$/u),
    ]),
    handScore: n.optional(),
    chips: n.optional(),
    mult: n.optional(),
    moneyAfter: z.number(),
  })
  .refine(
    (f) => f.selected.every((i) => i < f.hand.length) && new Set(f.selected).size === f.selected.length,
    '回放手牌索引错误',
  )
  .refine(
    (f) =>
      f.hand.length === f.handModifiers.length &&
      f.hand.every((card, i) => card !== '?' || f.handModifiers[i] === null) &&
      (!f.used?.applied || f.selected.length > 0) &&
      (!f.jokerHints ||
        (f.jokerHints.length === f.jokers.length &&
          f.jokers.every((card, i) => card !== '?' || f.jokerHints?.[i] === null))),
    '牌面属性与牌位不符或暗牌包含额外信息',
  )
  .refine((f) => {
    if (f.action === 'USE_CONSUMABLE') return f.used?.source === '库存' && f.consumables.includes(f.used.name)
    return !f.used || (f.action === 'PICK_PACK_CHOICE' && f.used.source === '卡包')
  }, '消耗牌使用记录与动作或库存不符')
  .refine(
    (f) =>
      (f.chips === undefined && f.mult === undefined) ||
      (f.chips !== undefined && f.mult !== undefined && Math.floor(f.chips * f.mult) === f.handScore),
    '单手筹码与倍率不符',
  )
const replay: z.ZodType<PokerReplayData> = z
  .strictObject({
    seed: pokerGame.shape.seed,
    jokerEffects: z.record(word.min(1), z.strictObject({ trigger: explanation, effect: explanation })),
    traces: z
      .array(
        z.strictObject({
          strategy: runId,
          game: pokerGame,
          frames: z.array(frame).min(1).max(10000),
        }),
      )
      .length(2),
  })
  .refine((data) => {
    const visible = new Set(data.traces.flatMap((t) => t.frames.flatMap((f) => f.jokers)))
    visible.delete('?')
    const names = Object.keys(data.jokerEffects)
    return names.length === visible.size && names.every((name) => visible.has(name))
  }, '小丑牌说明与可见牌名不符')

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
export function pokerKit(folder = join(import.meta.dirname, '../../content/benchmarks/poker-rogue')) {
  const root = join(import.meta.dirname, '../../tools/poker-rogue/kit')
  const files: Record<string, Uint8Array> = {}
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
    const path = join(name === 'prompt.md' ? folder : root, name)
    ensure(lstatSync(dirname(path)).isDirectory() && lstatSync(path).isFile(), '任务包仅允许普通文件 ' + name)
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
    const data = replay.parse(read(join(src, file)))
    ensure(data.seed + '.json' === file, '回放文件名与种子不一致')
    const tags = []
    if (!model && data.seed === 'TEST1234') tags.push('相同起手')
    for (const { id, stats, games } of sides) {
      const trace = data.traces.find((t) => t.strategy === id)
      const game = games.find((g) => g.seed === data.seed)
      ensure(trace && game && isDeepStrictEqual(trace.game, game), '回放与逐局结果不符 ' + file)
      ensure(
        trace.frames.length === game.steps &&
          trace.frames.at(-1)?.round === game.round &&
          Math.max(...trace.frames.map((f) => f.ante)) === game.peakAnte &&
          Math.max(...trace.frames.map((f) => f.handScore ?? 0)) === game.bestHandScore,
        '回放步数、进度或最高单手不符 ' + file,
      )
      ensure(
        trace.frames.every(
          (f, i, a) =>
            (!i || f.money === a[i - 1].moneyAfter) &&
            (f.action === 'PLAY_HAND') === (f.handScore !== undefined) &&
            (!i ||
              f.phase !== 'PLAYING_BLIND' ||
              a[i - 1].phase !== 'PLAYING_BLIND' ||
              f.round !== a[i - 1].round ||
              f.score === a[i - 1].score + (a[i - 1].handScore ?? 0)) &&
            (f.phase !== 'PLAYING_BLIND' || f.target > 0),
        ),
        '回放内的资金或计分数据有误 ' + file,
      )
      if (id !== 'greedy' && id !== 'random') {
        if (stats.bestHand === game.bestHandScore) tags.push('最高单手')
        if (game.status === 'win') tags.push('通关')
        else if (trace.frames.at(-1)?.blind === '首领关') tags.push('底注 ' + game.peakAnte + ' 首领失利')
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
