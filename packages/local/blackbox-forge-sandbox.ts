import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Example, Value } from '@llmbench/blackbox/puzzles'
import { Problem, type Mode } from '@llmbench/engine/project'

const worker = fileURLToPath(new URL('./blackbox-forge-worker.mjs', import.meta.url))
const runtime = dirname(fileURLToPath(import.meta.resolve('quickjs-wasi/package.json')))

function mount(src: string, dst: string) {
  return '--mount=type=bind,"src=' + src.replaceAll('"', '""') + '",dst=' + dst + ',readonly'
}

async function runWorker<T>(
  ctx: { signal: AbortSignal; mode: Mode },
  payload: unknown,
  timeoutMs = 20000,
): Promise<T> {
  ctx.signal.throwIfAborted()
  const name = 'llmbench-forge-' + randomUUID()
  const docker = ctx.mode === 'docker'
  const script = docker ? '/work/worker.mjs' : worker
  const lib = docker ? '/work/node_modules/quickjs-wasi' : runtime
  const args = docker
    ? [
        'run',
        '--rm',
        '--interactive',
        '--name=' + name,
        '--pull=never',
        '--network=none',
        '--read-only',
        '--user=65534:65534',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--memory=256m',
        '--memory-swap=256m',
        '--pids-limit=32',
        '--cpus=1',
        '--ipc=none',
        '--log-driver=none',
        mount(worker, script),
        mount(runtime, lib),
        '--entrypoint=/usr/local/bin/node',
        'node:24-slim',
      ]
    : []
  args.push(
    '--permission',
    '--allow-fs-read=' + script,
    '--allow-fs-read=' + lib,
    '--max-old-space-size=128',
    script,
  )
  const task = promisify(execFile)(docker ? 'docker' : process.execPath, args, {
    signal: ctx.signal,
    timeout: docker ? timeoutMs : Math.min(timeoutMs, 10000),
    killSignal: 'SIGKILL',
    maxBuffer: 8 * 1024 * 1024,
    env: docker ? process.env : {},
  })
  task.child.stdin?.on('error', () => {}).end(JSON.stringify(payload))
  try {
    return JSON.parse((await task).stdout) as T
  } catch {
    if (docker)
      await promisify(execFile)('docker', ['rm', '--force', name], { timeout: 5000 }).catch(
        () => {},
      )
    ctx.signal.throwIfAborted()
    throw new Problem('QuickJS 工坊沙箱不可用，请检查运行环境后重试', 503)
  }
}

export type VerifyWorkerResult =
  | {
      ok: true
      initial: Example
      examples: Example[]
      tests: Example[]
      hidden: Example[]
      reserve: Example[]
      probes: Example[]
    }
  | { ok: false; error: string; detail?: string }

export async function verifyPuzzleInSandbox(
  ctx: { signal: AbortSignal; mode: Mode },
  req: {
    seed: number
    validate: string
    generate: string
    solve: string
    initial: Value
    samples: Value[]
    tests: Value[]
    checks?: [Value, Value][]
    probeInputs?: Value[]
  },
) {
  return runWorker<VerifyWorkerResult>(ctx, { op: 'verify', ...req }, 22000)
}

export type ReimplWorkerResult =
  | { ok: true; outputs: string[] }
  | { ok: false; error: string; detail?: string }

export async function runReimplInSandbox(
  ctx: { signal: AbortSignal; mode: Mode },
  solution: string,
  inputs: Value[],
) {
  return runWorker<ReimplWorkerResult>(ctx, { op: 'reimpl', solution, inputs }, 18000)
}

export type QueryWorkerResult =
  | { ok: true; output: Value }
  | { ok: false; error: string; detail?: string }

export async function queryForgePuzzleInSandbox(
  ctx: { signal: AbortSignal; mode: Mode },
  req: { validate: string; solve: string; input: Value },
) {
  return runWorker<QueryWorkerResult>(ctx, { op: 'query', ...req }, 12000)
}
