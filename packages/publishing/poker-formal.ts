import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { parsePoker, type PokerResults } from '@llmbench/engine/poker'
import { ensure } from '@llmbench/common'
import { packSubmission, type Submission } from './poker-runner.ts'
import { Problem, type Mode } from '@llmbench/engine/project'

const exec = promisify(execFile)
const repo = resolve(import.meta.dirname, '../..')

export function pickPokerHighlightSeeds(model: PokerResults, greedy: PokerResults, limit = 4) {
  // Abnormal games count against the player but have no complete replay.
  const games = model.games.filter((g) => g.status === 'win' || g.status === 'loss')
  const baseline = new Map(greedy.games.map((g) => [g.seed, g.peakAnte]))
  const picks: string[] = []
  function add(seed?: string) {
    if (seed && !picks.includes(seed) && picks.length < limit) picks.push(seed)
  }
  const remaining = () => games.filter((g) => !picks.includes(g.seed))
  add(
    remaining().sort(
      (a, b) =>
        b.bestHandScore - a.bestHandScore ||
        Number(b.status === 'win') - Number(a.status === 'win') ||
        b.peakAnte - a.peakAnte,
    )[0]?.seed,
  )
  add(
    remaining().sort(
      (a, b) =>
        Number(b.status === 'win') - Number(a.status === 'win') ||
        b.peakAnte - a.peakAnte ||
        b.round - a.round ||
        b.bestHandScore - a.bestHandScore,
    )[0]?.seed,
  )
  add(
    remaining().sort((a, b) => {
      const ga = baseline.get(a.seed) ?? 0
      const gb = baseline.get(b.seed) ?? 0
      return gb - b.peakAnte - (ga - a.peakAnte) || gb - ga
    })[0]?.seed,
  )
  if (games.some((g) => g.seed === 'TEST1234')) add('TEST1234')
  for (const g of games) add(g.seed)
  return picks
}

type FormalSubmission = {
  outDir: string
  mode?: Mode
  signal?: AbortSignal
} & (
  | { submissionDir: string; submissionZip?: never }
  | { submissionZip: Buffer; submissionDir?: never }
)

// One validated snapshot for protocol checks and all games. Only the copied
// strategy and public checker are mounted, never the repository or session.
export async function withFormalSubmission<T>(
  opts: FormalSubmission,
  run: (submission: Submission) => Promise<T>,
) {
  const signal = opts.signal ?? new AbortController().signal
  signal.throwIfAborted()
  if ((opts.submissionDir !== undefined) === (opts.submissionZip !== undefined))
    throw new Problem('请指定策略目录或冻结 ZIP，二选一')
  const bytes = opts.submissionZip ?? packSubmission(resolve(opts.submissionDir))
  const { withCheckedPlayer } = await import('./poker-player.ts')
  mkdirSync(opts.outDir, { recursive: true, mode: 0o700 })
  return withCheckedPlayer({ dir: opts.outDir, signal, mode: opts.mode ?? 'docker' }, bytes, run)
}

export async function exportPokerReplays(
  outDir: string,
  seeds: string[],
  signal?: AbortSignal,
  engine?: string,
) {
  if (!seeds.length) return
  const replaysDir = join(outDir, 'replays')
  const script = join(repo, 'tools/poker-rogue/export.py')
  await exec(
    'uv',
    [
      'run',
      '--no-project',
      script,
      ...(engine ? ['--engine', engine] : []),
      '--run',
      outDir,
      '--out',
      outDir,
      '--strategy-id',
      'candidate',
      '--seeds',
      ...seeds,
    ],
    { cwd: repo, signal, maxBuffer: 1024 * 1024 },
  )
  ensure(
    seeds.every((s) => existsSync(join(replaysDir, s + '.json'))),
    '正式回放导出不完整',
  )
  return replaysDir
}

export async function evaluatePoker(
  opts: FormalSubmission & {
    workers?: number
    captureReplays?: boolean
    repoRoot?: string
    onProgress?: (completed: number, total: number) => void
  },
) {
  const workers = opts.workers ?? 2
  ensure(Number.isInteger(workers) && workers > 0 && workers <= 16, '并发数请使用 1 至 16 的整数')
  const outDir = resolve(opts.outDir)
  const paired = join(outDir, 'paired')
  const resultsPath = join(paired, 'results.json')
  const actions = join(outDir, 'actions')
  ensure(
    !existsSync(paired) && !existsSync(actions) && !existsSync(join(outDir, 'replays')),
    '请为正式对照选择新的输出目录',
  )
  const greedy = parsePoker(
    JSON.parse(
      readFileSync(
        join(opts.repoRoot ?? repo, 'content/benchmarks/poker-rogue/baselines/greedy.json'),
        'utf8',
      ),
    ),
  )
  const { runBatch } = await import(
    new URL('../../tools/poker-rogue/batch.mjs', import.meta.url).href
  )
  const { engineRoot, limits } = await import(
    new URL('../../tools/poker-rogue/session.mjs', import.meta.url).href
  )
  const engine = engineRoot()
  const seeds = await withFormalSubmission(opts, async (player) => {
    // Keep the actual actions from the official games. Re-running a stochastic
    // policy after ranking could produce a different match or disclose a seed.
    const scratch = opts.captureReplays ? mkdtempSync(join(outDir, '.actions-')) : undefined
    try {
      await runBatch(
        {
          mode: 'paired',
          engine,
          limits,
          workers,
          out: paired,
          actionsDir: scratch,
          onProgress: opts.onProgress,
        },
        player,
      )
      opts.signal?.throwIfAborted()
      ensure(existsSync(resultsPath), '引擎或客户端异常，未生成正式成绩，请检查 paired/report.json')
      const results = parsePoker(JSON.parse(readFileSync(resultsPath, 'utf8')))
      const picked = pickPokerHighlightSeeds(results, greedy)
      if (scratch && picked.length) {
        mkdirSync(actions, { mode: 0o700 })
        for (const seed of picked) {
          const file = seed + '.json'
          renameSync(join(scratch, file), join(actions, file))
        }
      }
      return picked
    } finally {
      if (scratch) rmSync(scratch, { force: true, recursive: true })
    }
  })
  const replaysDir = opts.captureReplays
    ? await exportPokerReplays(outDir, seeds, opts.signal, engine)
    : undefined
  return { outDir, resultsPath, replaysDir, seeds }
}
