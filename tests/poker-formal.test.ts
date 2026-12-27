import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { play } from 'poker-rogue-engine/runner'
import {
  evaluatePoker,
  exportPokerReplays,
  pickPokerHighlightSeeds,
  withFormalSubmission,
} from '@llmbench/publishing/poker-formal'
import { packSubmission } from '@llmbench/publishing/poker-runner'
import { parsePoker, POKER_COUNT, type PokerReplayData } from '../packages/engine/poker.ts'

const repo = join(import.meta.dirname, '..')
const example = join(repo, 'tools/poker-rogue/kit/examples')
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
function scratch(t: TestContext, root = tmpdir()) {
  const folder = mkdtempSync(join(root, 'poker-formal-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

test('正式评测与开发服务共用提交限制，拒绝目录链接、本机自定义策略及越界 ZIP', async (t) => {
  const root = scratch(t)
  const dir = join(root, 'submission')
  mkdirSync(dir)
  symlinkSync(join(example, 'main.mjs'), join(dir, 'main.mjs'))
  assert.throws(() => packSubmission(dir), /符号链接/)
  const demo = unzipSync(packSubmission(example))
  const opts = { outDir: join(root, 'round'), mode: 'local' as const }
  for (const [extra, expected] of [
    [{ 'main.mjs': strToU8('throw Error("untrusted")') }, /Docker/],
    [{ '../escape': strToU8('x') }, /ZIP/],
  ] as const) {
    const submissionZip = Buffer.from(zipSync({ ...demo, ...extra }))
    await assert.rejects(evaluatePoker({ ...opts, submissionZip }), expected)
  }
  assert.ok(!existsSync(join(root, 'escape')))
  assert.ok(!existsSync(join(opts.outDir, 'paired')))
  await assert.rejects(evaluatePoker({ ...opts, submissionDir: example, workers: 0 }), /并发数/)
})

test('正式批次固定使用 1000 局，在第一局后中止不留下半成品成绩或策略副本', async (t) => {
  const outDir = scratch(t)
  const control = new AbortController()
  const progress: number[] = []
  await assert.rejects(
    evaluatePoker({
      outDir,
      submissionZip: packSubmission(example),
      mode: 'local',
      workers: 1,
      captureReplays: true,
      signal: control.signal,
      onProgress(done, total) {
        control.abort()
        progress.push(done)
        assert.equal(total, POKER_COUNT)
        const scratchDir = readdirSync(outDir).find((name) => name.startsWith('.actions-'))!
        assert.ok(read(join(outDir, scratchDir, 'TEST1234.json')).length)
      },
    }),
    { name: 'AbortError' },
  )
  assert.deepEqual(progress, [1])
  assert.deepEqual(readdirSync(outDir), ['paired'])
  assert.deepEqual(readdirSync(join(outDir, 'paired')), [])
})

test('异常对局计入正式成绩，精选回放只挑正常结束的对局', () => {
  const greedy = parsePoker(
    read(join(repo, 'content/benchmarks/poker-rogue/baselines/greedy.json')),
  )
  const participant = structuredClone(greedy)
  participant.games.forEach((g, i) => {
    if (i !== 2) g.status = 'timeout'
  })
  assert.deepEqual(pickPokerHighlightSeeds(participant, greedy), [participant.games[2].seed])
  participant.games[2].status = 'agent_error'
  assert.deepEqual(pickPokerHighlightSeeds(participant, greedy), [])
})

test('游戏包按留存动作导出双轨回放，逐局成绩不符时拒绝发布', async (t) => {
  const seed = 'TEST1234'
  const { row, replay } = await play({ seed, agent: 'greedy' })
  assert.ok(replay)
  const prepare = (score: number) => {
    const out = scratch(t)
    mkdirSync(join(out, 'paired'))
    mkdirSync(join(out, 'actions'))
    writeFileSync(join(out, 'actions', seed + '.json'), JSON.stringify(replay.actions))
    writeFileSync(
      join(out, 'paired/results.json'),
      JSON.stringify({
        games: [{ ...row, bestHandScore: score }],
      }),
    )
    return out
  }
  const dir = await exportPokerReplays(prepare(row.bestHandScore), [seed])
  const { traces }: PokerReplayData = read(join(dir!, seed + '.json'))
  assert.deepEqual(
    traces.map((trace) => trace.game),
    [row, row],
  )
  assert.deepEqual(traces[0].frames, traces[1].frames)
  const bad = prepare(row.bestHandScore + 1)
  await assert.rejects(exportPokerReplays(bad, [seed]), /与正式成绩不符/)
  assert.ok(!existsSync(join(bad, 'replays')))
})

test(
  'Docker 正式通道隔离协议检查与对局，按原动作导出匿名同种子回放',
  { skip: process.env.LLMBENCH_DOCKER !== '1' },
  async (t) => {
    const outDir = scratch(t, repo)
    const { engineAt, engineRoot, game } = await import(
      new URL('../tools/poker-rogue/session.mjs', import.meta.url).href
    )
    const seed = 'TEST1234'
    await withFormalSubmission({ submissionDir: example, outDir }, async (player) => {
      const engine = engineAt(engineRoot())
      try {
        const { row } = await player.withPolicy<{ row: { status: string } }>((launch) =>
          game(engine, seed, launch),
        )
        assert.match(row.status, /^(win|loss)$/)
        const { actions } = await engine.request('export_replay')
        mkdirSync(join(outDir, 'actions'))
        mkdirSync(join(outDir, 'paired'))
        writeFileSync(join(outDir, 'actions', seed + '.json'), JSON.stringify(actions))
        writeFileSync(join(outDir, 'paired/results.json'), JSON.stringify({ games: [row] }))
      } finally {
        engine.stop()
      }
    })
    const dir = await exportPokerReplays(outDir, [seed])
    assert.equal(dir, join(outDir, 'replays'))
    assert.deepEqual(readdirSync(dir), [seed + '.json'])
    const data: PokerReplayData = read(join(dir, seed + '.json'))
    assert.deepEqual(
      data.traces.map((trace) => trace.strategy),
      ['candidate', 'greedy'],
    )
    assert.ok(data.traces.every((trace) => trace.frames.length === trace.game.steps))
  },
)
