import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compilePoker, compilePokerResults } from '../packages/cli/poker.ts'
import { parsePoker, summarizePoker, type PokerReplayData } from '../packages/engine/poker.ts'

const root = join(import.meta.dirname, '..', 'content', 'benchmarks', 'poker-rogue')
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const sample = () => parsePoker(json(join(root, 'baselines', 'greedy.json')))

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
        if (f.phase === 'PLAYING_BLIND' && next?.phase === 'PLAYING_BLIND' && next.round === f.round)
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

test('模型精选局与贪心逐局成绩一致，同种子基线可共存，拒绝错配与篡改', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'poker-replays-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const id = 'deepseek-v4.1-flash-1214-high-dsh'
  const src = join(root, 'runs', id)
  compilePoker(root, out)
  const stats = compilePokerResults(src, out, id)
  assert.ok('labels' in stats)
  const seeds = Object.keys(stats.labels)
  assert.deepEqual(seeds, ['TEST12GU', 'TEST127P', 'TEST12Q8', 'TEST128M'])
  assert.match(stats.labels.TEST12GU, /最高单手.*通关/)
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
  const file = join(scratch, 'replays', 'TEST12GU.json')
  const data: PokerReplayData = json(join(src, 'replays', 'TEST12GU.json'))
  const best = data.traces[0].frames[185]
  assert.equal(best.handScore, stats.bestHand)
  assert.deepEqual(best.jokers, ['未断选票', '蓝图', '照片', '头脑风暴', '喜与悲'])
  assert.match(data.jokerEffects['未断选票'].effect, /第一张额外触发 2 次/)
  assert.equal(best.jokerHints?.[3], '闪箔 · 筹码加 50')
  assert.deepEqual(best.handModifiers[1], { enhancement: 'Mult', permaChips: 10 })
  assert.deepEqual(
    best.selected.map((i) => best.hand[i]),
    ['KH'],
  )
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
  const inventory = data.traces[0].frames[63]
  inventory.consumables = []
  writeFileSync(file, JSON.stringify(data))
  assert.throws(() => compilePokerResults(scratch, out, id), /消耗牌使用记录与动作或库存不符/)
  inventory.consumables = ['皇帝']
  best.mult = 1
  writeFileSync(file, JSON.stringify(data))
  assert.throws(() => compilePokerResults(scratch, out, id), /单手筹码与倍率不符/)
  best.mult = 42320
  data.traces[1].game.bestHandScore++
  writeFileSync(file, JSON.stringify(data))
  assert.throws(() => compilePokerResults(scratch, out, id), /回放与逐局结果不符/)
})

test('Kimi 正式成绩、同种子回放及标准包选择的牌面一致', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'poker-kimi-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const id = 'kimi-k3.1-pro-high-kimi-code'
  const deepseek = 'deepseek-v4.1-flash-1214-high-dsh'
  compilePoker(root, out)
  const stats = compilePokerResults(join(root, 'runs', id), out, id)
  assert.equal(stats.completed, 1000)
  assert.equal(stats.wins, 9)
  assert.equal(stats.meanAnte, 3.422)
  assert.equal(stats.bestHand, 228660)
  assert.ok('labels' in stats)
  assert.deepEqual(Object.keys(stats.labels), ['TEST12VB', 'TEST12DW', 'TEST12GU', 'TEST127P'])
  assert.match(stats.labels.TEST12DW, /通关/)
  assert.match(stats.labels.TEST12VB, /最高单手/)
  const read = (seed: string): PokerReplayData => json(join(out, 'replays', id, seed + '.json'))
  const win = read('TEST12DW').traces[0]
  assert.equal(win.strategy, id)
  assert.equal(win.frames[74].detail, '选择梅花 4 · 幸运牌 · 全息版 · 金色蜡封')
  const hand = win.frames[172]
  assert.deepEqual(hand.hand.slice(5, 7), ['4C', '4C'])
  assert.deepEqual(hand.handModifiers[5], { permaChips: 5 })
  assert.deepEqual(hand.handModifiers[6], {
    enhancement: 'Lucky',
    edition: 'Holographic',
    seal: 'Gold',
  })
  for (const seed of ['TEST12GU', 'TEST127P']) {
    const other: PokerReplayData = json(join(root, 'runs', deepseek, 'replays', seed + '.json'))
    assert.deepEqual(read(seed).traces[1], other.traces[1])
  }
})

test('Kimi K3.2 Flash 的回放保留正式局的出牌顺序和翠绿之叶的连续出售', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'poker-kimi-flash-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const id = 'kimi-k3.2-flash-high-kimi-code-cli'
  compilePoker(root, out)
  const stats = compilePokerResults(join(root, 'runs', id), out, id)
  assert.equal(stats.completed, 1000)
  assert.equal(stats.wins, 29)
  assert.equal(stats.meanAnte, 4.344)
  assert.deepEqual(stats.reached, [1000, 945, 843, 679, 442, 246, 128, 61, 29])
  assert.ok('labels' in stats)
  assert.match(stats.labels.TEST1299, /最高单手.*通关/)
  assert.match(stats.labels.TEST127P, /贪心领先.*贪心最远进度/)
  assert.match(stats.labels.TEST126U, /底注 8 首领失利/)
  const read = (seed: string): PokerReplayData => json(join(out, 'replays', id, seed + '.json'))
  const peak = read('TEST1299').traces[0].frames[221]
  assert.equal(peak.hand[peak.selected[0]], 'KS')
  assert.equal(peak.handScore, Math.floor(341 * (38 * 3 ** 3 * 1.5 ** 4 * 2.9 + 11)))
  assert.equal(peak.handScore, stats.bestHand)
  const leaf = read('TEST126U').traces[0]
  const sales = leaf.frames.slice(242, 248)
  assert.equal(sales[0].detail, '出售蓝色小丑')
  assert.equal(sales[0].handModifiers.filter((c) => c?.debuffed).length, 8)
  assert.ok(sales[1].handModifiers.every((c) => !c?.debuffed))
  assert.ok(sales.every((f) => f.action === 'SELL_JOKER'))
  assert.deepEqual(leaf.frames[248].jokers, [])
  const last = leaf.frames.at(-1)!
  assert.equal(last.score + last.handScore!, 11758)
  const pair = read('TEST12BG').traces[0].frames.at(-1)!
  assert.deepEqual(
    pair.selected.map((i) => pair.hand[i]),
    ['10C', '8C', '8D', '4S', '4C'],
  )
  assert.equal(pair.handScore, 314 * 17)
  assert.equal(pair.target - pair.score - pair.handScore!, 797)
  const [flash, greedy] = read('TEST127P').traces
  assert.equal(flash.strategy, id)
  assert.equal(greedy.strategy, 'greedy')
  assert.deepEqual(flash.frames[100].jokers.slice(0, 2), ['特技演员', '杂技演员'])
  assert.equal(flash.frames[100].handScore, 545 * 6)
  assert.equal(greedy.game.peakAnte, 7)
})

test('Gemini 正式成绩与四组回放一致，暗牌不影响可见的用牌记录', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'poker-gemini-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const id = 'gemini-4-neon-high-antigravity-cli'
  compilePoker(root, out)
  const stats = compilePokerResults(join(root, 'runs', id), out, id)
  assert.equal(stats.completed, 1000)
  assert.equal(stats.meanAnte, 6.968)
  assert.equal(stats.wins, 619)
  assert.ok('labels' in stats)
  assert.deepEqual(Object.keys(stats.labels), ['TEST12OM', 'TEST127P', 'TEST124S', 'TEST12Q8'])
  const data: PokerReplayData = json(join(out, 'replays', id, 'TEST12OM.json'))
  const [model, greedy] = data.traces
  assert.equal(model.strategy, id)
  assert.equal(greedy.strategy, 'greedy')
  assert.deepEqual(model.frames[1].hand, greedy.frames[1].hand)
  const [empress, devil, after] = model.frames.slice(192, 195)
  assert.deepEqual(empress.consumables, ['皇后', '恶魔'])
  assert.deepEqual(devil.consumables, ['恶魔'])
  assert.deepEqual(after.consumables, [])
  for (const [frame, next, enhancement] of [
    [empress, devil, 'Mult'],
    [devil, after, 'Gold'],
  ] as const) {
    assert.equal(frame.hand[1], '?')
    assert.equal(frame.handModifiers[1], null)
    assert.equal(frame.used?.name, frame.consumables[0])
    assert.deepEqual(frame.used?.applied, { enhancement })
    for (const i of frame.selected) assert.equal(next.handModifiers[i]?.enhancement, enhancement)
  }
  const best = model.frames[294]
  assert.equal(best.handScore, 1113833905)
  assert.equal(best.handScore, Math.floor(552 * 12 * 9 ** 4 * 2.25 ** 4))
  assert.equal(best.handScore, stats.bestHand)
})

test('MiniMax 四组回放保留正式成绩、原始小丑牌顺序与用牌目标', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'poker-minimax-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const id = 'minimax-m4-high-dsh'
  compilePoker(root, out)
  const stats = compilePokerResults(join(root, 'runs', id), out, id)
  assert.equal(stats.completed, 1000)
  assert.equal(stats.wins, 3)
  assert.equal(stats.meanAnte, 3.913)
  assert.equal(stats.bestHand, 93525)
  assert.deepEqual(stats.reached, [1000, 935, 818, 648, 357, 110, 35, 10, 3])
  assert.ok('labels' in stats)
  assert.deepEqual(Object.keys(stats.labels), ['TEST12IP', 'TEST12D7', 'TEST12JT', 'TEST12Q8'])
  assert.match(stats.labels.TEST12IP, /最高单手/)
  assert.match(stats.labels.TEST12IP, /通关/)
  const read = (seed: string): PokerReplayData => json(join(out, 'replays', id, seed + '.json'))
  assert.equal(read('TEST12IP').traces[0].frames[148].handScore, stats.bestHand)
  const [model, greedy] = read('TEST12D7').traces
  assert.equal(model.strategy, id)
  assert.equal(greedy.strategy, 'greedy')
  assert.equal(model.frames[216].handScore, 16929)
  assert.deepEqual(model.frames[225].jokers.slice(2, 4), ['吸血鬼', '备用裤子'])
  const last = model.frames.at(-1)!
  assert.equal(last.score + (last.handScore ?? 0), 92185)
  assert.equal(model.game.status, 'loss')
  const pack = read('TEST12JT').traces[0].frames[104]
  assert.equal(pack.used?.name, '太阳')
  assert.deepEqual(pack.selected, [0])
  const shop = read('TEST12Q8').traces[0].frames[70]
  assert.equal(shop.action, 'NEXT_ROUND')
  assert.equal(shop.money, 20)
})

test('Gemini Helium 正式成绩与回放保留玻璃牌调位、最高单手和首领失利', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'poker-helium-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const id = 'gemini-helium-high-antigravity-cli'
  compilePoker(root, out)
  const stats = compilePokerResults(join(root, 'runs', id), out, id)
  assert.equal(stats.completed, 1000)
  assert.equal(stats.wins, 221)
  assert.equal(stats.meanAnte, 5.202)
  assert.deepEqual(stats.reached, [1000, 957, 873, 757, 575, 424, 339, 277, 221])
  assert.ok('labels' in stats)
  assert.deepEqual(Object.keys(stats.labels), ['TEST12EW', 'TEST127P', 'TEST12IO', 'TEST12Q8'])
  assert.match(stats.labels.TEST12EW, /最高单手.*通关/)
  assert.match(stats.labels.TEST127P, /贪心最远进度/)
  assert.match(stats.labels.TEST12Q8, /贪心领先/)
  const read = (seed: string): PokerReplayData => json(join(out, 'replays', id, seed + '.json'))
  const [model, greedy] = read('TEST12EW').traces
  assert.equal(model.strategy, id)
  assert.equal(greedy.strategy, 'greedy')
  const [justice, , move, best] = model.frames.slice(268, 272)
  assert.equal(justice.used?.name, '正义')
  assert.deepEqual(justice.selected, [0])
  assert.equal(move.jokers[3], '未断选票')
  assert.equal(best.jokers[0], '未断选票')
  assert.deepEqual(best.selected, [0])
  assert.equal(best.hand[0], 'KC')
  assert.equal(best.handModifiers[0]?.enhancement, 'Glass')
  assert.equal(best.handScore, 355 * 6 * 4 ** 5 * 2.25)
  assert.equal(best.handScore, stats.bestHand)
  const loss = read('TEST12IO').traces[0]
  assert.equal(loss.frames[239].detail, '出售未断选票')
  assert.equal(loss.game.status, 'loss')
  const last = loss.frames.at(-1)!
  assert.equal(last.target - last.score - last.handScore!, 6374)
})

test('精选回放只统计实际用牌，区分库存和开包，并保留本步结果', () => {
  const dir = join(root, 'runs', 'deepseek-v4.1-flash-1214-high-dsh', 'replays')
  const replays: PokerReplayData[] = ['TEST12GU', 'TEST127P', 'TEST12Q8', 'TEST128M'].map((seed) =>
    json(join(dir, seed + '.json')),
  )
  const uses = (side: number) =>
    replays.flatMap(({ traces }) => traces[side].frames.flatMap((f) => (f.used ? [f.used] : [])))
  const deepseek = uses(0)
  assert.equal(deepseek.length, 69)
  assert.equal(deepseek.filter((u) => u.kind === '塔罗牌').length, 42)
  assert.equal(deepseek.filter((u) => u.kind === '星球牌').length, 23)
  assert.equal(deepseek.filter((u) => u.kind === '幻灵牌').length, 4)
  assert.equal(deepseek.filter((u) => u.source === '库存').length, 28)
  const greedy = uses(1)
  assert.equal(greedy.length, 26)
  assert.ok(greedy.every((u) => u.kind === '星球牌' && u.source === '卡包'))
  const frames = replays[0].traces[0].frames
  assert.equal(frames[63].used?.effect, '生成 世界 · 隐者')
  assert.deepEqual(frames[64].consumables, ['世界', '隐者'])
  assert.equal(frames[64].used?.effect, '获得 20 元')
  assert.deepEqual(frames[65].consumables, ['世界'])
  assert.equal(frames[168].used?.effect, '生成 魔术师')
  assert.deepEqual(frames[181].consumables, ['审判', '魔术师'])
  assert.deepEqual(frames[182].consumables, frames[181].consumables)
  assert.deepEqual(frames[181].used, {
    name: '正义',
    kind: '塔罗牌',
    source: '卡包',
    effect: '1 张手牌变为玻璃牌',
    applied: { enhancement: 'Glass' },
  })
  assert.deepEqual(frames[181].handModifiers[0], { permaChips: 100 })
  assert.deepEqual(replays[2].traces[0].frames[137].used?.applied, { seal: 'Red' })
  const discard = replays[3].traces[0].frames[36]
  assert.match(discard.detail, /弃掉.*升级/)
  assert.equal(discard.used, undefined)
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
