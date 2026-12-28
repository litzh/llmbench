import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { publishRun } from '@llmbench/publishing/publish'
import { compilePoker, compilePokerResults } from '@llmbench/publishing/poker'
import { parsePoker, summarizePoker, type PokerReplayData } from '@llmbench/poker'

const root = join(import.meta.dirname, '..', 'content', 'benchmarks', 'poker-rogue')
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const sample = () => parsePoker(json(join(root, 'baselines', 'greedy.json')))

test('Poker 旧入口沿用专项包的评测集与成绩接口', async () => {
  const suite = await import('@llmbench/poker/suite')
  const legacy = await import('@llmbench/engine/poker')
  assert.equal((await import('@llmbench/engine/poker-suite')).pokerSeeds, suite.pokerSeeds)
  assert.equal(legacy.pokerSeeds, suite.pokerSeeds)
  assert.equal(legacy.parsePoker, parsePoker)
  assert.equal(legacy.summarizePoker, summarizePoker)
})

test('成对基线从逐局数据重算，回放记录与各自成绩和动作前手牌一致', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'poker-check-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const { baselines, labels } = compilePoker(root, out)
  const [greedy, random] = baselines.map((b) => b.stats)
  assert.deepEqual(greedy.reached, [1000, 930, 717, 398, 81, 13, 1, 0, 0])
  assert.deepEqual(random.reached, [1000, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.equal(greedy.meanAnte, 3.14)
  assert.equal(random.meanAnte, 1)
  assert.equal(greedy.completed, 1000)
  assert.equal(random.completed, 1000)
  assert.equal(Object.keys(labels).length, 4)
  for (const seed of Object.keys(labels)) {
    const replay: PokerReplayData = json(join(out, 'replays', seed + '.json'))
    for (const trace of replay.traces) {
      const { frames, game } = trace
      const row = parsePoker(json(join(out, 'baselines', trace.strategy + '.json'))).games.find(
        (g) => g.seed === seed,
      )
      assert.deepEqual(row, game)
      assert.equal(frames.at(-1)?.round, game.round)
      assert.equal(Math.max(...frames.map((f) => f.ante)), game.peakAnte)
      assert.equal(frames[0].phase, 'BLIND_SELECT')
      for (const [i, f] of frames.entries()) {
        const next = frames[i + 1]
        if (
          f.phase === 'PLAYING_BLIND' &&
          next?.phase === 'PLAYING_BLIND' &&
          next.round === f.round
        )
          assert.equal(next.score, f.score + (f.handScore ?? 0))
      }
    }
  }
  const first: PokerReplayData = json(join(out, 'replays', 'TEST1234.json'))
  const [a, b] = first.traces.map((t) => t.frames[1])
  assert.deepEqual(a.hand, b.hand)
  assert.deepEqual(a.hand, ['AC', 'KS', 'KH', '9S', '9D', '4H', '3S', '2S'])
  assert.deepEqual(
    [a.handScore, b.handScore].sort((x, y) => x! - y!),
    [60, 116],
  )
  const example = JSON.parse(
    readFileSync(join(root, 'protocol.md'), 'utf8').split('```json\n')[1].split('\n')[0],
  )
  assert.deepEqual(example, sample().games[0])
})

// Build a candidate from the current public fixture. No model submissions,
// sessions or archive files are needed to exercise the replay validator.
function candidateFixture(dir: string, strategy: string) {
  const model = parsePoker(json(join(root, 'baselines/random.json')))
  model.strategy = strategy
  const resultsPath = join(dir, 'results.json')
  const replaysDir = join(dir, 'replays')
  mkdirSync(replaysDir, { recursive: true })
  for (const seed of ['TEST1234', 'TEST127P', 'TEST12CT', 'TEST12FI']) {
    const data: PokerReplayData = json(join(root, 'baselines/replays', seed + '.json'))
    const player = data.traces.find((trace) => trace.strategy === 'random')!
    player.strategy = strategy
    for (const frame of data.traces.flatMap((t) => t.frames)) {
      if (frame.handScore !== undefined) {
        frame.chips = frame.handScore
        frame.mult = 1
      }
    }
    if (seed === 'TEST12CT') {
      // Give this synthetic candidate a winning record and a few special frames.
      Object.assign(player.game, { status: 'win', round: 24, peakAnte: 8, bossesDefeated: 8 })
      Object.assign(
        model.games.find((game) => game.seed === seed)!,
        player.game,
      )
      Object.assign(player.frames.at(-1)!, { round: 24, ante: 8 })
      const special = player.frames.find((f, i) => i > 1 && f.action === 'DISCARD')!
      special.hand[0] = '?'
      special.handModifiers[0] = null
      special.jokers = ['?']
      special.action = 'USE_CONSUMABLE'
      special.consumables = ['皇帝']
      special.used = { name: '皇帝', kind: '塔罗牌', source: '库存', effect: '生成塔罗牌' }
    }
    writeFileSync(join(replaysDir, seed + '.json'), JSON.stringify(data))
  }
  writeFileSync(resultsPath, JSON.stringify(model))
  return { resultsPath, replaysDir }
}

test('Poker 自动收录将匿名回放关联到最终实验 ID，真实重建站点并保留原始证据', async (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'poker-publication-'))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  const benchmark = 'poker-rogue'
  const src = join(repo, 'content/benchmarks', benchmark)
  mkdirSync(src, { recursive: true })
  for (const file of ['benchmark.yaml', 'prompt.md', 'protocol.md', 'baselines'])
    cpSync(join(root, file), join(src, file), { recursive: true })
  mkdirSync(join(repo, 'content/topics'))
  writeFileSync(join(repo, 'content/topics/agent.yaml'), 'name: 智能体编程\n')
  const id = 'example-2.5-high'
  const source = candidateFixture(join(repo, 'formal-temporary-batch'), 'candidate')
  const output = await publishRun({
    benchmark,
    id,
    model: 'Demo Model',
    registerModel: true,
    repoRoot: repo + '/',
    ...source,
  })
  const data = join(repo, 'apps/site/public/data')
  const [item] = json(join(data, 'catalog.json')).benchmarks
  const [run] = item.runs
  assert.equal(run.id, id)
  assert.equal(run.model, 'demo-model')
  assert.equal(run.poker.count, 1000)
  assert.equal(run.poker.wins, 1)
  assert.equal(Object.keys(run.poker.labels).length, 4)
  assert.equal(json(join(data, benchmark, 'results', id + '.json')).strategy, id)
  for (const seed of Object.keys(run.poker.labels)) {
    const file = seed + '.json'
    const published = json(join(output.dir, 'replays', file)) as PokerReplayData
    assert.deepEqual(
      published.traces.map((trace) => trace.strategy),
      [id, 'greedy'],
    )
    assert.deepEqual(json(join(data, benchmark, 'replays', id, file)), published)
    assert.equal(json(join(source.replaysDir, file)).traces[0].strategy, 'candidate')
  }
  assert.equal(json(source.resultsPath).strategy, 'candidate')
})

test('模型精选局与贪心逐局成绩一致，同种子基线可共存，拒绝错配与篡改', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'poker-replays-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const id = 'test-player-v1'
  const src = join(out, 'candidate')
  candidateFixture(src, id)
  compilePoker(root, out)
  const stats = compilePokerResults(src, out, id)
  assert.ok('labels' in stats)
  const seeds = Object.keys(stats.labels)
  assert.deepEqual(seeds.sort(), ['TEST1234', 'TEST127P', 'TEST12CT', 'TEST12FI'])
  assert.match(stats.labels.TEST12CT, /最高单手.*通关/)
  const model = parsePoker(json(join(src, 'results.json')))
  const greedy = sample()
  for (const seed of seeds) {
    const data: PokerReplayData = json(join(out, 'replays', id, seed + '.json'))
    const [a, b] = data.traces
    assert.equal(a.strategy, id)
    assert.equal(b.strategy, 'greedy')
    assert.deepEqual(
      a.game,
      model.games.find((g) => g.seed === seed),
    )
    assert.deepEqual(
      b.game,
      greedy.games.find((g) => g.seed === seed),
    )
    assert.deepEqual(a.frames[1].hand, b.frames[1].hand)
    for (const trace of data.traces) {
      for (const frame of trace.frames) {
        if (frame.action === 'PLAY_HAND')
          assert.equal(Math.floor(frame.chips! * frame.mult!), frame.handScore)
      }
    }
  }
  const baseline: PokerReplayData = json(join(out, 'replays', 'TEST127P.json'))
  assert.ok(baseline.traces.some((t) => t.strategy === 'random'))
  const scratch = join(out, 'scratch')
  mkdirSync(join(scratch, 'replays'), { recursive: true })
  copyFileSync(join(src, 'results.json'), join(scratch, 'results.json'))
  const file = join(scratch, 'replays', 'TEST12CT.json')
  const data: PokerReplayData = json(join(src, 'replays', 'TEST12CT.json'))
  const best = data.traces[0].frames.find((f) => f.handScore === stats.bestHand)!
  assert.equal(best.handScore, stats.bestHand)
  const faceDown = data.traces[0].frames.find((f) => f.hand.includes('?'))!
  const hidden = faceDown.hand.indexOf('?')
  assert.equal(faceDown.handModifiers[hidden], null)
  faceDown.handModifiers[hidden] = { seal: 'Red' }
  writeFileSync(file, JSON.stringify(data))
  assert.throws(() => compilePokerResults(scratch, out, id), /暗牌包含额外信息/)
  faceDown.handModifiers[hidden] = null
  const jokers = data.traces[0].frames.find((f) => f.jokers.includes('?'))!
  jokers.jokerHints = jokers.jokers.map(() => '当前失效')
  writeFileSync(file, JSON.stringify(data))
  assert.throws(() => compilePokerResults(scratch, out, id), /暗牌包含额外信息/)
  delete jokers.jokerHints
  const inventory = data.traces[0].frames.find((f) => f.action === 'USE_CONSUMABLE')!
  inventory.consumables = []
  writeFileSync(file, JSON.stringify(data))
  assert.throws(() => compilePokerResults(scratch, out, id), /消耗牌使用记录与动作或库存不符/)
  inventory.consumables = ['皇帝']
  best.mult = 2
  writeFileSync(file, JSON.stringify(data))
  assert.throws(() => compilePokerResults(scratch, out, id), /单手筹码与倍率不符/)
  best.mult = 1
  data.traces[1].game.bestHandScore++
  writeFileSync(file, JSON.stringify(data))
  assert.throws(() => compilePokerResults(scratch, out, id), /回放与逐局结果不符/)
})

test('拒绝不完整、种子顺序错误、额外字段及与推进深度冲突的成绩', () => {
  const data = sample()
  assert.throws(() => parsePoker({ ...data, engine: '0.0.1' }))
  assert.throws(() => parsePoker({ ...data, games: data.games.slice(1) }))
  assert.throws(() => parsePoker({ ...data, games: data.games.toReversed() }))
  assert.throws(() => parsePoker({ ...data, score: 0.9 }))
  assert.throws(() =>
    parsePoker({ ...data, games: [{ ...data.games[0], status: 'win' }, ...data.games.slice(1)] }),
  )
  assert.throws(() =>
    parsePoker({ ...data, games: [{ ...data.games[0], internal: {} }, ...data.games.slice(1)] }),
  )
  data.games[1].seed = data.games[0].seed
  assert.throws(() => parsePoker(data), /种子/)
})

test('胜率和到达率以尝试局数为分母，超时和异常不参与平均值', () => {
  const data = sample()
  for (const g of data.games) g.status = 'timeout'
  const empty = summarizePoker(data)
  assert.equal(empty.meanAnte, null)
  assert.equal(empty.meanRound, null)
  Object.assign(data.games[0], { status: 'win', peakAnte: 8, round: 24, bossesDefeated: 8 })
  Object.assign(data.games[1], { status: 'invalid_action', invalidActions: 1 })
  const s = summarizePoker(parsePoker(data))
  assert.equal(s.wins, 1)
  assert.equal(s.completed, 1)
  assert.equal(s.count, 1000)
  assert.equal(s.timeouts, 998)
  assert.equal(s.invalidActions, 1)
  assert.equal(s.meanAnte, 8)
  assert.equal(s.meanRound, 24)
  assert.equal(s.reached.at(-1), 1)
})
