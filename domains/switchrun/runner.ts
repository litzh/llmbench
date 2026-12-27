import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import type { Level } from 'switch/run/game'
import {
  outputLimit,
  startupMs,
  runSolver as solve,
  type SolverExecutor,
  type SolverOptions,
  type DuelExecutor,
} from 'switch/run/runner'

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

const isolated = [
  '--interactive',
  '--pull=never',
  '--network=none',
  '--read-only',
  '--cpus=1',
  '--pids-limit=64',
  '--cap-drop=ALL',
  '--security-opt=no-new-privileges',
  '--user=65534:65534',
  '--log-driver=none',
]

const dockerSolver: SolverExecutor = async ({ cwd, args, signal }, run) => {
  signal?.throwIfAborted()
  const id = await docker([
    'create',
    ...isolated,
    '--memory=1g',
    '--memory-swap=1g',
    '--ipc=none',
    '--workdir=/work',
    readOnlyMount(cwd),
    '--entrypoint=/usr/bin/env',
    'node:24-slim',
    '-i',
    '/usr/local/bin/node',
    ...args,
  ])
  if (!/^[0-9a-f]{64}$/.test(id)) throw new Error('Docker 未返回有效的容器 ID')
  // A killed Docker CLI may leave the container alive. Abort and normal
  // teardown must wait for the same removal before Switch releases the mount.
  let removing: Promise<string> | undefined
  const remove = () => (removing ??= docker(['rm', '--force', id]))
  const stop = () => void remove().catch(() => {})
  signal?.addEventListener('abort', stop, { once: true })
  const start = async () => {
    signal?.throwIfAborted()
    return run(spawn('docker', ['start', '--attach', '--interactive', id]))
  }
  const outcome = await start().then(
    (result) => ({ result }),
    (error: Error) => ({ error }),
  )
  signal?.removeEventListener('abort', stop)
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
  signal?.throwIfAborted()
  if ('error' in outcome) throw outcome.error
  return outcome.result
}

const dockerDuel: DuelExecutor = ({ flags, worker }) => {
  const name = 'llmbench-arena-' + randomUUID()
  const child = spawn('docker', [
    'run',
    '--rm',
    ...isolated,
    '--name=' + name,
    '--memory=512m',
    '--memory-swap=512m',
    'node:24-slim',
    'node',
    ...flags,
    '--input-type=module',
    '-e',
    worker,
  ])
  return {
    child,
    startupMs,
    async cleanup() {
      if (child.exitCode === 0) return
      try {
        await docker(['rm', '--force', name])
      } catch (err) {
        if (!(err instanceof Error && err.message.includes('No such container')))
          throw new Error('对战容器清理失败，请检查 ' + name, { cause: err })
      }
    },
  }
}

type Mode = 'local' | 'docker'
function select<T>(mode: Mode, isolated: T) {
  if (mode === 'docker') return isolated
  if (mode === 'local') return undefined
  throw new Error('需要明确选择 docker 或 local 沙箱')
}
export const solverExecutor = (mode: Mode) => select(mode, dockerSolver)
export const duelExecutor = (mode: Mode) => select(mode, dockerDuel)

// A missing or invalid LLMBench mode must never select Switch's trusted default.
export async function runSolver(
  source: string,
  map: Level,
  { sandbox, ...options }: Omit<SolverOptions, 'executor'> & { sandbox: Mode },
) {
  return solve(source, map, { ...options, executor: solverExecutor(sandbox) })
}
