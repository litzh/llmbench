import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parsePoker, pokerGame, type PokerGame, type PokerSummary } from '../packages/engine/poker.ts'

const fixture = join(import.meta.dirname, 'fixtures', 'poker-runner')
const cli = join(import.meta.dirname, '..', 'tools', 'poker-rogue', 'evaluate.mjs')

// Exercise the same CLI, pipes and working directories as a submitted program,
// without requiring a local game engine or launching a full 1,000-game run.
function invoke(t: TestContext, scenario: string, args: string[], expectedStatus: number) {
  const root = mkdtempSync(join(tmpdir(), 'poker runner-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const engine = join(root, 'engine')
  const agent = join(root, 'player')
  const out = join(root, 'output')
  mkdirSync(join(engine, 'src', 'server'), { recursive: true })
  mkdirSync(agent)
  copyFileSync(join(fixture, 'engine.mjs'), join(engine, 'src', 'server', 'index.ts'))
  writeFileSync(join(engine, 'package.json'), JSON.stringify({ type: 'module', version: '0.1.0' }))
  copyFileSync(join(fixture, 'main.mjs'), join(agent, 'main.mjs'))
  writeFileSync(
    join(agent, 'agent.json'),
    JSON.stringify({
      name: '测试策略',
      command: ['node', 'main.mjs', scenario, 'one argument'],
    }),
  )
  const result = spawnSync(
    process.execPath,
    [
      cli,
      '--engine',
      engine,
      '--agent',
      agent,
      '--out',
      out,
      '--model',
      'test',
      '--state',
      root,
      ...args,
    ],
    {
      cwd: root,
      env: { ...process.env, POKER_TEST_PRIVATE: 'local-only' },
      encoding: 'utf8',
      timeout: 10000,
    },
  )
  assert.ifError(result.error)
  assert.equal(result.status, expectedStatus, result.stderr + result.stdout)
  assert.ok(!existsSync(join(out, 'results.json')), '不完整的试跑不能生成网站导入文件')
  return out
}

function evaluate(t: TestContext, scenario: string, args: string[], expectedStatus: number) {
  const out = invoke(t, scenario, args, expectedStatus)
  const report: { mode: string; strategy: string; games: PokerGame[]; summary: PokerSummary } =
    JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'))
  for (const row of report.games) pokerGame.parse(row)
  assert.equal(report.strategy, '测试策略')
  assert.doesNotMatch(JSON.stringify(report.games), /local-only|not-part-of-decide/)
  return report
}

test('统一评测按种子顺序记录并发结果，隔离玩家数据，合并候选页并允许每步四次预览', (t) => {
  const report = evaluate(t, 'normal', ['--mode', 'smoke', '--workers', '2'], 0)
  assert.equal(report.mode, 'smoke')
  assert.deepEqual(report.games, [
    {
      seed: 'DEMO296',
      status: 'loss',
      peakAnte: 1,
      round: 1,
      steps: 2,
      bestHandScore: 20,
      bossesDefeated: 0,
      invalidActions: 0,
    },
    {
      seed: 'DEMO297',
      status: 'win',
      peakAnte: 8,
      round: 8,
      steps: 16,
      bestHandScore: 160,
      bossesDefeated: 8,
      invalidActions: 0,
    },
    {
      seed: 'DEMO298',
      status: 'loss',
      peakAnte: 2,
      round: 2,
      steps: 4,
      bestHandScore: 40,
      bossesDefeated: 1,
      invalidActions: 0,
    },
  ])
  assert.equal(report.summary.completed, 3)
  assert.equal(report.summary.wins, 1)
  assert.deepEqual(report.summary.reached, [3, 2, 1, 1, 1, 1, 1, 1, 1])
  assert.throws(() => parsePoker(report))
})

test('非法动作保留已完成进度，单个工作进程继续其余对局', (t) => {
  const report = evaluate(t, 'invalid', ['--mode', 'dev', '--games', '3', '--workers', '1'], 1)
  assert.equal(report.mode, 'dev')
  assert.deepEqual(
    report.games.map((g) => g.status),
    ['invalid_action', 'win', 'loss'],
  )
  assert.equal(report.games[0].steps, 1)
  assert.equal(report.games[0].round, 1)
  assert.equal(report.games[0].invalidActions, 1)
  assert.equal(report.summary.invalidActions, 1)
  assert.equal(report.summary.completed, 2)
  assert.equal(report.summary.meanAnte, 5)
})

test('区分步数上限与非玩家视角，异常后重建引擎继续跑局', (t) => {
  const report = evaluate(t, 'normal', ['--mode', 'dev', '--games', '6', '--workers', '1'], 1)
  assert.deepEqual(
    report.games.slice(3).map((g) => [g.seed, g.status, g.steps]),
    [
      ['DEMO299', 'step_limit', 2],
      ['DEMO29A', 'engine_error', 0],
      ['DEMO29B', 'loss', 2],
    ],
  )
  assert.equal(report.summary.completed, 4)
})

test('完整对照组禁止修改局数或决策预算', (t) => {
  for (const flag of ['--games', '--timeout-ms']) {
    const out = invoke(t, 'normal', ['--mode', 'paired', flag, '1'], 1)
    assert.ok(!existsSync(out))
  }
})

test('预览占用当前决策时限，超时后的迟到响应不影响下一局', (t) => {
  const report = evaluate(
    t,
    'slow-preview',
    ['--mode', 'smoke', '--games', '2', '--workers', '1', '--timeout-ms', '250'],
    1,
  )
  assert.deepEqual(
    report.games.map((g) => g.status),
    ['timeout', 'win'],
  )
  assert.equal(report.summary.completed, 1)
})

for (const [scenario, status, steps = 1] of [
  ['preview-phase', 'protocol_error', 0],
  ['preview-limit', 'protocol_error'],
  ['preview-invalid', 'protocol_error'],
  ['preview-large', 'protocol_error'],
  ['wrong-id', 'protocol_error'],
  ['malformed', 'protocol_error'],
  ['extra-output', 'protocol_error', 2],
  ['mixed', 'protocol_error'],
  ['crash', 'agent_error'],
  ['engine-error', 'engine_error'],
  ['timeout', 'timeout'],
] as const) {
  test('统一评测区分异常 ' + scenario, (t) => {
    const options = ['--mode', 'smoke', '--games', '1']
    if (scenario === 'timeout') options.push('--startup-ms', '2000', '--timeout-ms', '200')
    const report = evaluate(t, scenario, options, 1)
    assert.equal(report.games.length, 1)
    assert.equal(report.games[0].status, status)
    assert.equal(report.games[0].steps, steps)
    assert.equal(report.summary.completed, 0)
    assert.equal(report.summary.meanAnte, null)
    assert.equal(report.summary.timeouts, Number(status === 'timeout'))
  })
}
