import { execFile } from 'node:child_process'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Problem, type Mode } from '@llmbench/engine/project'
import { disposableContainer } from '@llmbench/sandbox/node'

const worker = fileURLToPath(new URL('./blackbox-worker.mjs', import.meta.url))
const runtimes = {
  forge: fileURLToPath(import.meta.resolve('blackbox/forge/worker')),
  grade: fileURLToPath(import.meta.resolve('blackbox/sandbox/vm')),
}
const runtime = dirname(fileURLToPath(import.meta.resolve('quickjs-wasi/package.json')))

export async function runBlackboxWorker<T>(
  kind: keyof typeof runtimes,
  ctx: { signal: AbortSignal; mode: Mode },
  payload: unknown,
  timeoutMs = 20000,
): Promise<T> {
  ctx.signal.throwIfAborted()
  if (ctx.mode !== 'docker' && ctx.mode !== 'local')
    throw new Problem('需要明确选择 docker 或 local 沙箱')
  const modulePath = runtimes[kind]
  const docker = ctx.mode === 'docker'
  const script = docker ? '/work/worker.mjs' : worker
  const runner = docker ? '/work/guest.mjs' : modulePath
  const lib = docker ? '/work/node_modules/quickjs-wasi' : runtime
  const args = [
    '--permission',
    '--allow-fs-read=' + script,
    '--allow-fs-read=' + runner,
    '--allow-fs-read=' + lib,
    '--max-old-space-size=128',
    script,
    runner,
    kind,
  ]
  const container = docker
    ? disposableContainer(
        kind,
        {
          memory: '256m',
          pids: 32,
          mounts: [
            [worker, script],
            [modulePath, runner],
            [runtime, lib],
          ],
          entrypoint: '/usr/local/bin/node',
          args,
        },
        { timeout: 5000, maxBuffer: 64 * 1024 },
      )
    : undefined
  const input = JSON.stringify(payload)
  const task = promisify(execFile)(
    container ? 'docker' : process.execPath,
    container?.args ?? args,
    {
      signal: ctx.signal,
      timeout: docker ? timeoutMs : Math.min(timeoutMs, kind === 'grade' ? 8000 : 10000),
      killSignal: 'SIGKILL',
      maxBuffer: (kind === 'grade' ? 2 : 8) * 1024 * 1024,
      env: docker ? process.env : {},
    },
  )
  task.child.stdin?.on('error', () => {}).end(input)
  try {
    return JSON.parse((await task).stdout) as T
  } catch {
    await container?.cleanup().catch(() => {})
    ctx.signal.throwIfAborted()
    if (kind === 'grade') throw new Problem('QuickJS 复测进程不可用，请检查运行环境后原样重试', 503)
    throw new Problem('QuickJS 工坊沙箱不可用，请检查运行环境后重试', 503)
  }
}
