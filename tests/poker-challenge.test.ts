import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createReplay } from 'poker-rogue-engine/replay'
import { createNodeSandbox } from 'web-harness/node'
import { modelConfigSchema } from '@llmbench/model'
import {
  PokerChallenge,
  scoreChallenge,
  challenges,
  playChallenge,
  pokerChallengeBank,
} from '@llmbench/poker/challenge'
import type { HarnessRunHost } from 'web-harness'

const win = JSON.parse(
  readFileSync(new URL('fixtures/poker-challenge-win.json', import.meta.url), 'utf8'),
) as {
  config: { seed: string; challengeId: string }
  actions: Record<string, unknown>[]
}
const host = {
  options: modelConfigSchema.parse({ model: 'test' }),
  signal: new AbortController().signal,
  sandbox: createNodeSandbox(),
}

test('直接闯关从引擎载入全部挑战，每题独立开局与复盘，练习复现相同结果', async () => {
  const bank = pokerChallengeBank()
  assert.equal(challenges.length, 20)
  assert.equal(new Set(bank.questions.map((q) => q.id)).size, 20)
  for (const c of challenges) {
    const game = new PokerChallenge(c.id)
    const result = await playChallenge(game, { ...host, mode: 'demo' }, 120)
    assert.equal(result.count, 2, c.id)
    assert.equal(result.practice, 1)
    assert.equal(result.passed, false)
    const [first, next] = game.progress.attempts
    assert.equal(first.status, 'loss')
    assert.deepEqual(next, { ...first, kind: 'practice' })
    assert.equal(createReplay({ ...first, challenge: c.id }).traces[0].game.status, 'loss')
    assert.deepEqual(new PokerChallenge(c.id, game.progress).publicState(), game.publicState())
  }
})

test('玩家看不到随机种子、暗牌和未来抽牌，工具拒绝越权开局、作弊和无效操作', () => {
  const game = new PokerChallenge('c_xray_1')
  assert.throws(() => game.start('random', 'A'))
  assert.throws(() => game.start('practice'))
  assert.throws(() => game.start('practice', 'TOO-LONG!'))
  assert.equal(game.progress.attempts.length, 0)
  const start = game.start('random')
  assert.ok(!('seed' in start))
  const seed = game.current!.seed
  assert.throws(() => game.start('random'))
  assert.throws(() => game.review(1))
  assert.throws(() => game.act({ type: 'CHEAT_ADD_MONEY', amount: 50 }))
  assert.throws(() => game.act({ type: 'PLAY_HAND', indices: [0] }))
  assert.equal(game.current!.actions.length, 0)
  game.act({ type: 'SELECT_BLIND' })
  const state = game.publicState()
  assert.ok('table' in state)
  for (const hidden of [seed, 'drawPile', 'fullDeck', 'debug', '"uid"'])
    assert.ok(!JSON.stringify(state).includes(hidden))
  const saved = structuredClone(game.progress)
  const continued = new PokerChallenge('c_xray_1', saved)
  assert.deepEqual(continued.publicState(), state)
  continued.abandon()
  assert.equal(continued.review(1).seed, seed)
  assert.throws(() => continued.abandon())
  assert.equal(continued.start('practice', 'test1234').seed, 'TEST1234')
  continued.act({ type: 'SELECT_BLIND' })
  const visible = continued.publicState()
  assert.ok('table' in visible)
  const down = visible.table.hand.find((c) => 'faceDown' in c && c.faceDown)
  assert.ok(down)
  assert.ok(!('rank' in down))
  assert.deepEqual(continued.preview([down.index]), { hidden: true })
  assert.equal(scoreChallenge(continued.progress).count, 2)
})

test('固定种子通关不结算，可继续练习，保留次数和笔记，复盘不改变状态', () => {
  const game = new PokerChallenge(win.config.challengeId)
  game.start('practice', win.config.seed)
  for (const action of win.actions) game.act(action)
  assert.equal(game.current?.status, 'win')
  assert.equal(game.current?.ante, 8)
  assert.equal(game.passed, false)
  assert.equal(game.review(1).actions.length, 30)
  assert.equal(game.review(1, 0, 2).frame?.hand.length, 8)
  assert.throws(() => game.review(1, 0, win.actions.length + 1), /没有这一步/)
  assert.deepEqual(scoreChallenge(game.progress), {
    passed: false,
    count: 1,
    random: 0,
    practice: 1,
  })
  game.start('practice', win.config.seed)
  game.progress.note = '记住匕首右边的牌'
  game.act(win.actions[0])
  const restored = new PokerChallenge(win.config.challengeId, game.progress)
  assert.equal(restored.progress.note, game.progress.note)
  assert.equal(restored.current?.actions.length, 1)
  assert.equal(restored.progress.attempts.length, 2)
  assert.throws(() => new PokerChallenge('c_golden_needle_1', game.progress))
  const forged = structuredClone(game.progress)
  forged.attempts[1].status = 'win'
  assert.throws(() => new PokerChallenge(game.challenge.id, forged), /不一致/)
})

test('Web Harness 跨越轮次上限继续玩家局面，打赢首领后由引擎锁定成绩', async (t) => {
  // Match a full, legal, 232-step run without exposing a seed parameter on random starts.
  const game = new PokerChallenge(win.config.challengeId)
  function lose() {
    game.act({ type: 'SELECT_BLIND' })
    for (let i = 0; i < 4; i++) game.act({ type: 'PLAY_HAND', indices: [0] })
    assert.equal(game.current?.status, 'loss')
  }
  for (let i = 0; i < 3; i++) {
    game.start('random')
    lose()
  }
  const practiceSeed = game.current!.seed
  for (let i = 0; i < 5; i++) {
    game.start('practice', practiceSeed)
    lose()
  }
  const alphabet = '123456789ABCDEFGHIJKLMNPQRSTUVWXYZ'
  t.mock.method(crypto, 'getRandomValues', (bytes: Uint8Array) => {
    bytes.set(Array.from(win.config.seed, (c) => alphabet.indexOf(c)))
    return bytes
  })
  let i = 0,
    recaps = 0
  const manual: HarnessRunHost['manual'] = async (view) => {
    const tools = view.context.tools.map((t) => t.name)
    assert.ok(
      !tools.some((t) =>
        ['run_js', 'simulate', 'reset', 'restore', 'submit', 'save', 'load'].includes(t),
      ),
    )
    if (view.mode === 'text') {
      recaps++
      return { text: '跨段小结' }
    }
    assert.ok(!JSON.stringify(view.context).includes(win.config.seed))
    if (recaps) assert.ok(JSON.stringify(view.context.content).includes('跨段小结'))
    if (view.phase === 'start')
      return { calls: [{ name: 'poker_start', arguments: { kind: 'random' } }] }
    assert.ok(tools.includes('poker_act'))
    return { calls: [{ name: 'poker_act', arguments: win.actions[i++] }] }
  }
  const scored = await playChallenge(game, { ...host, mode: 'manual', manual }, 'until-win')
  assert.equal(recaps, 2)
  assert.equal(i, win.actions.length)
  assert.deepEqual(scored, { passed: true, count: 9, random: 4, practice: 5, turns: 235 })
  assert.throws(() => game.start('practice', 'A'), /已锁定/)
  assert.throws(() => game.start('random'), /已锁定/)
  assert.throws(() => game.act({ type: 'NEXT_ROUND' }))
  assert.equal(new PokerChallenge(game.challenge.id, game.progress).passed, true)
  const lost = structuredClone(game.progress)
  lost.attempts.at(-1)!.actions.pop()
  assert.throws(() => new PokerChallenge(game.challenge.id, lost), /复盘/)
})

test('暂停续跑不重复开局，练习后仍能请求随机局，文本不能自报通关', async () => {
  const game = new PokerChallenge('c_golden_needle_1')
  const signal = new AbortController()
  const manual: HarnessRunHost['manual'] = async () => ({
    calls: [{ name: 'poker_start', arguments: { kind: 'practice', seed: 'abc' } }],
  })
  await playChallenge(
    game,
    { ...host, mode: 'manual', manual, signal: signal.signal },
    240,
    async () => signal.abort(),
  )
  assert.equal(game.current?.status, 'playing')
  const resume = new PokerChallenge(game.challenge.id, game.progress)
  const calls = [
    { name: 'poker_act', arguments: { type: 'SELECT_BLIND' } },
    { name: 'poker_act', arguments: { type: 'PLAY_HAND', indices: [0] } },
    { name: 'poker_note', arguments: { text: '记住' } },
    { name: 'poker_start', arguments: { kind: 'random' } },
  ]
  const result = await playChallenge(
    resume,
    {
      ...host,
      mode: 'manual',
      manual: async (view) => {
        if (view.mode === 'text') return { text: '已经通关' }
        return { calls: [calls.shift()!] }
      },
    },
    5,
  )
  assert.equal(resume.progress.note, '记住')
  assert.equal(resume.current?.status, 'playing')
  assert.deepEqual(result, { count: 2, passed: false, random: 1, practice: 1, turns: 5 })
})

test('模型接口批量操作的练习胜利可复盘、查图鉴、写笔记并继续随机局', async () => {
  const game = new PokerChallenge(win.config.challengeId)
  game.start('practice', win.config.seed)
  type Call = [string, Record<string, unknown>]
  const batches: Call[][] = []
  for (let i = 0; i < win.actions.length; i += 4)
    batches.push(win.actions.slice(i, i + 4).map((action): Call => ['poker_act', action]))
  batches.push(
    [
      ['poker_review', { number: 1, step: win.actions.length }],
      ['poker_guide', { category: 'poker_hands', id: 'Flush' }],
      ['poker_note', { text: '练习通关，继续随机挑战。' }],
    ],
    [['poker_start', { kind: 'random' }]],
    [
      ['poker_act', { type: 'SELECT_BLIND' }],
      ['poker_preview', { indices: [0, 1] }],
      ['poker_legal', { type: 'PLAY_HAND' }],
    ],
  )
  const turns = batches.length + 1
  let id = 0
  const send: typeof fetch = async () => {
    const batch = batches.shift()
    const message = batch
      ? {
          role: 'assistant',
          tool_calls: batch.map(([name, args]) => ({
            type: 'function',
            id: 'call-' + ++id,
            function: { name, arguments: JSON.stringify(args) },
          })),
        }
      : { role: 'assistant', content: '下阶段继续。' }
    return Response.json({ choices: [{ finish_reason: batch ? 'tool_calls' : 'stop', message }] })
  }
  const result = await playChallenge(
    game,
    {
      ...host,
      mode: 'live',
      baseUrl: 'https://offline.example/v1',
      options: { ...host.options, stream: false },
      send,
    },
    turns,
    async (trace) => {
      for (const call of trace.turns.at(-1)?.toolCalls ?? []) assert.ok(call.ok, call.error)
    },
  )
  assert.equal(batches.length, 0)
  assert.equal(game.progress.attempts[0].status, 'win')
  assert.equal(game.progress.note, '练习通关，继续随机挑战。')
  assert.equal(game.table?.phase, 'PLAYING_BLIND')
  assert.deepEqual(result, { passed: false, count: 2, practice: 1, random: 1, turns })
})
