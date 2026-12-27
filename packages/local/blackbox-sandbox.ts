import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Problem, type Mode } from '@llmbench/engine/project'

const worker = fileURLToPath(new URL('./blackbox-worker.mjs', import.meta.url))
const runtimes = {
  forge: fileURLToPath(import.meta.resolve('blackbox/forge/worker')),
  grade: fileURLToPath(import.meta.resolve('blackbox/sandbox/vm')),
}
const runtime = dirname(fileURLToPath(import.meta.resolve('quickjs-wasi/package.json')))

function mount(src: string, dst: string) {
  return '--mount=type=bind,"src=' + src.replaceAll('"', '""') + '",dst=' + dst + ',readonly'
}

export async function runBlackboxWorker<T>(
  kind: keyof typeof runtimes,
  ctx: { signal: AbortSignal; mode: Mode },
  payload: unknown,
  timeoutMs = 20000,
): Promise<T> {
  ctx.signal.throwIfAborted()
  const modulePath = runtimes[kind]
  const name = 'llmbench-' + kind + '-' + randomUUID()
  const docker = ctx.mode === 'docker'
  const script = docker ? '/work/worker.mjs' : worker
  const runner = docker ? '/work/guest.mjs' : modulePath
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
        mount(modulePath, runner),
        mount(runtime, lib),
        '--entrypoint=/usr/local/bin/node',
        'node:24-slim',
      ]
    : []
  args.push(
    '--permission',
    '--allow-fs-read=' + script,
    '--allow-fs-read=' + runner,
    '--allow-fs-read=' + lib,
    '--max-old-space-size=128',
    script,
    runner,
    kind,
  )
  const task = promisify(execFile)(docker ? 'docker' : process.execPath, args, {
    signal: ctx.signal,
    timeout: docker ? timeoutMs : Math.min(timeoutMs, kind === 'grade' ? 8000 : 10000),
    killSignal: 'SIGKILL',
    maxBuffer: (kind === 'grade' ? 2 : 8) * 1024 * 1024,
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
    if (kind === 'grade') throw new Problem('QuickJS 复测进程不可用，请检查运行环境后原样重试', 503)
    throw new Problem('QuickJS 工坊沙箱不可用，请检查运行环境后重试', 503)
  }
}
