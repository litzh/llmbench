import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { queryForgePuzzleInSandbox } from '@llmbench/local/blackbox-forge-sandbox'
import { packSubmission, withSubmission } from '@llmbench/publishing/poker-runner'
import { withContainer } from '@llmbench/sandbox/node'
import { duelExecutor } from '@llmbench/switchrun/runner'

const id = 'a'.repeat(64)
const limits = { timeout: 5000, maxBuffer: 65536 }

// Exercise the host adapters without a daemon, image, or untrusted guest.
function fakeDocker(t: TestContext, created = id) {
  const dir = mkdtempSync(join(tmpdir(), 'sandbox-'))
  const file = join(dir, 'docker')
  writeFileSync(
    file,
    `#!${process.execPath}
    const args = process.argv.slice(2)
    require('node:fs').appendFileSync(__filename + '.log', JSON.stringify(args) + '\\n')
    if (args[0] === 'create') console.log(${JSON.stringify(created)})
    if (args[0] === 'run') process.exit(125)
    if (args[0] === 'start') console.log('阶段样例通过\\n背面牌样例通过')
    `,
    { mode: 0o755 },
  )
  const original = process.env.PATH
  process.env.PATH = dir
  t.after(() => {
    process.env.PATH = original
    rmSync(dir, { recursive: true, force: true })
  })
  const calls = (): string[][] =>
    readFileSync(file + '.log', 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  return { dir, calls }
}

function verifyLimits(args: string[], memory: string, pids: number) {
  const flags = args.slice(1, args.indexOf('--'))
  for (const flag of [
    '--interactive',
    '--pull=never',
    '--network=none',
    '--read-only',
    '--cpus=1',
    '--pids-limit=' + pids,
    '--memory=' + memory,
    '--memory-swap=' + memory,
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--user=65534:65534',
    '--log-driver=none',
  ])
    assert.ok(flags.includes(flag), flag)
  const mounts = flags.filter((f) => f.startsWith('--mount='))
  assert.ok(mounts.every((f) => f.endsWith(',readonly')))
  return mounts
}

test('Docker 在挂载目录释放前等待取消清理，取消与正常退出只删除一次', async (t) => {
  const { calls } = fakeDocker(t)
  const controller = new AbortController()
  const run = () =>
    withContainer(
      { memory: '1g', args: ['node'] },
      { ...limits, signal: controller.signal },
      async (args) => {
        assert.deepEqual(args, ['start', '--attach', '--interactive', id])
        controller.abort()
      },
    )
  await assert.rejects(run(), { name: 'AbortError' })
  await assert.rejects(run(), { name: 'AbortError' })
  const sequence = calls()
  assert.equal(sequence[0][0], 'create')
  assert.deepEqual(sequence.slice(1), [['rm', '--force', id]])
})

test('Docker 拒绝异常容器编号，不启动或删除其他容器', async (t) => {
  const { calls } = fakeDocker(t, 'invalid')
  await assert.rejects(
    withContainer({ memory: '1g', args: ['node'] }, limits, async () => assert.fail()),
    /容器 ID/,
  )
  assert.deepEqual(
    calls().map((c) => c[0]),
    ['create'],
  )
})

test('Poker 仅协议检查挂载 checker，策略容器隔离运行且批次中断时清理', async (t) => {
  const { dir, calls } = fakeDocker(t)
  const ctx = { dir, mode: 'docker', signal: new AbortController().signal } as const
  const bytes = packSubmission(join(import.meta.dirname, '../tools/poker-rogue/kit/examples'))
  await withSubmission(ctx, bytes, bytes, async (submission) => {
    const stub = new Uint8Array()
    await submission.check({ 'check.mjs': stub, 'process.mjs': stub, 'fixtures/scenes.json': stub })
    await assert.rejects(
      submission.withPolicy(async () => {
        throw Error('中断批次')
      }),
      /中断批次/,
    )
  })
  const [check, start, cleaned, play, removed] = calls()
  assert.equal(verifyLimits(check, '1g', 64).length, 2)
  assert.ok(check.some((v) => v.endsWith(',dst=/checker,readonly')))
  assert.deepEqual(start, ['start', '--attach', id])
  assert.deepEqual(cleaned, ['rm', '--force', id])
  assert.equal(verifyLimits(play, '1g', 64).length, 1)
  assert.ok(play.some((v) => v.endsWith(',dst=/submission,readonly')))
  assert.ok(play.includes('--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m'))
  assert.ok(play.includes('--env=UV_OFFLINE=1'))
  assert.deepEqual(removed, ['rm', '--force', id])
})

test('BlackBox 与 Arena 启动失败后按名称清理，各自保留挂载与资源限制', async (t) => {
  const { calls } = fakeDocker(t)
  const signal = new AbortController().signal
  await assert.rejects(
    queryForgePuzzleInSandbox({ signal, mode: 'docker' }, { validate: '', solve: '', input: 1 }),
    /工坊沙箱不可用/,
  )
  const duel = duelExecutor('docker')!({ flags: [], worker: '', signal })
  await once(duel.child, 'close')
  await duel.cleanup!()
  await duel.cleanup!()
  const sequence = calls()
  assert.equal(sequence.length, 4)
  const [forge, removeForge, arena, removeArena] = sequence
  assert.equal(verifyLimits(forge, '256m', 32).length, 3)
  assert.ok(forge.includes('--ipc=none'))
  assert.equal(verifyLimits(arena, '512m', 64).length, 0)
  for (const [args, cleanup] of [
    [forge, removeForge],
    [arena, removeArena],
  ]) {
    assert.deepEqual(args.slice(0, 2), ['run', '--rm'])
    const name = args.find((arg) => arg.startsWith('--name='))!.slice(7)
    assert.deepEqual(cleanup, ['rm', '--force', name])
  }
})
