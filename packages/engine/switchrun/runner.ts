import { execFile } from 'node:child_process'
import {
  chmodSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { execute, nodeArgs, outputLimit, startupMs } from './kit/execute.ts'
import type { Level, Move } from './game.ts'
import type { Replay } from './judge.ts'
import { certify, solverMap } from './publish.ts'

export type SolverOptions = {
  sandbox: 'docker' | 'local'
  timeoutMs: number
  baselineGame?: string
  signal?: AbortSignal
  stagingRoot?: string
  // Public development trials also keep legal inputs that didn't reach the goal.
  onMoves?: (moves: Move[]) => void
}
export type SolverResult = {
  status: 'ok' | 'unsolved' | 'timeout' | 'error' | 'invalid'
  elapsedMs: number
  proof?: Replay
  error?: string
}

const worker = readFileSync(new URL('runner-worker.mjs', import.meta.url), 'utf8')

// Keep the outer temporary directory private. Inside the read-only mount the
// non-root container user needs read access even with a restrictive host umask.
function stage(root: string, source: string, baselineGame?: string) {
  const cwd = join(root, 'work')
  const dirs = [cwd, join(cwd, 'submission')]
  const files = [
    ['package.json', '{"type":"module"}'],
    ['submission/solver.ts', source],
    ['runner-worker.mjs', worker],
  ]
  if (baselineGame) {
    dirs.push(join(cwd, 'sdk'))
    files.push(['sdk/game.ts', baselineGame])
  }
  for (const path of dirs) {
    mkdirSync(path)
    chmodSync(path, 0o755)
  }
  for (const [name, data] of files) {
    const path = join(cwd, name)
    writeFileSync(path, data)
    chmodSync(path, 0o644)
  }
  return cwd
}

const exec = promisify(execFile)
async function docker(args: string[]) {
  const { stdout } = await exec('docker', args, {
    timeout: startupMs,
    killSignal: 'SIGKILL',
    maxBuffer: outputLimit,
  })
  return stdout.trim()
}

// Docker parses --mount as CSV. Quote the whole src= field, including its key.
function readOnlyMount(cwd: string) {
  const source = /[,"\r\n]/.test(cwd) ? '"src=' + cwd.replaceAll('"', '""') + '"' : 'src=' + cwd
  return '--mount=type=bind,' + source + ',dst=/work,readonly'
}

async function judge(
  cwd: string,
  map: Level,
  options: SolverOptions,
  entryArgs: string[],
  container?: string,
): Promise<SolverResult> {
  options.signal?.throwIfAborted()
  const result = await execute(cwd, map, options.timeoutMs, { container, entryArgs })
  options.signal?.throwIfAborted()
  if (result.status === 'unsolved') options.onMoves?.([])
  if (result.status !== 'ok') return result
  const { elapsedMs, moves } = result
  options.onMoves?.(moves)
  try {
    return { status: 'ok', elapsedMs, proof: certify(map, moves).proof }
  } catch (e) {
    return { status: 'invalid', elapsedMs, error: (e as Error).message }
  }
}

// 'local' is only for trusted development code. Never fall back to it on a
// Docker error. Infrastructure errors reject so a batch cannot score an outage.
export async function runSolver(
  source: string,
  level: Level,
  options: SolverOptions,
): Promise<SolverResult> {
  const { sandbox, timeoutMs, baselineGame } = options
  options.signal?.throwIfAborted()
  if (sandbox !== 'local' && sandbox !== 'docker') throw new Error('需要明确选择 docker 或 local')
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1)
    throw new Error('求解时限必须为有效的正整数毫秒数')
  const map = solverMap(level)
  const root = mkdtempSync(join(realpathSync(options.stagingRoot ?? tmpdir()), 'switchrun-'))
  try {
    const cwd = stage(root, source, baselineGame)
    const entryArgs = baselineGame ? ['../sdk/game.ts'] : []
    if (sandbox === 'local') return await judge(cwd, map, options, entryArgs)
    const id = await docker([
      'create',
      '--interactive',
      '--pull=never',
      '--network=none',
      '--read-only',
      '--cpus=1',
      '--memory=1g',
      '--memory-swap=1g',
      '--pids-limit=64',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--user=65534:65534',
      '--log-driver=none',
      '--ipc=none',
      '--workdir=/work',
      readOnlyMount(cwd),
      '--entrypoint=/usr/bin/env',
      'node:24-slim',
      '-i',
      '/usr/local/bin/node',
      ...nodeArgs,
      ...entryArgs,
    ])
    if (!/^[0-9a-f]{64}$/.test(id)) throw new Error('Docker 未返回有效的容器 ID')
    // Killing an attached Docker CLI alone does not kill the container. Preserve the
    // original outcome if removal also fails, and never score an infrastructure outage.
    let removing: Promise<string> | undefined
    const remove = () => (removing ??= docker(['rm', '--force', id]))
    // Abort interrupts the current container. Await that same removal below so
    // errors still reach the organizer and no second rm races with the first.
    const stop = () => void remove().catch(() => {})
    options.signal?.addEventListener('abort', stop, { once: true })
    const outcome = await judge(cwd, map, options, entryArgs, id).then(
      (result) => ({ result }),
      (error: Error) => ({ error }),
    )
    options.signal?.removeEventListener('abort', stop)
    try {
      await remove()
    } catch (cleanup) {
      const message = 'Docker 容器清理失败，请检查 ' + id
      if ('error' in outcome)
        throw new AggregateError([outcome.error, cleanup], outcome.error.message + '。' + message)
      throw new Error(message + '。清理前对局状态为 ' + outcome.result.status, {
        cause: { cleanup, result: outcome.result },
      })
    }
    options.signal?.throwIfAborted()
    if ('error' in outcome) throw outcome.error
    return outcome.result
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
