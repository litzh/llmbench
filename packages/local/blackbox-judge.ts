import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { correct, type Check } from '@llmbench/blackbox/protocol'
import type { Example } from '@llmbench/blackbox/puzzles'
import { Problem, type Context } from '@llmbench/engine/project'

const worker = fileURLToPath(new URL('./blackbox-worker.mjs', import.meta.url))
const runtime = dirname(fileURLToPath(import.meta.resolve('quickjs-wasi/package.json')))

function mount(src: string, dst: string) {
  return '--mount=type=bind,"src=' + src.replaceAll('"', '""') + '",dst=' + dst + ',readonly'
}

export async function gradeProgram(
  { signal, mode }: Context,
  solution: string,
  hidden: Example[],
): Promise<Check> {
  signal.throwIfAborted()
  const name = 'llmbench-box-' + randomUUID()
  const docker = mode === 'docker'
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
    signal,
    timeout: docker ? 18000 : 8000,
    killSignal: 'SIGKILL',
    maxBuffer: 2 * 1024 * 1024,
    env: docker ? process.env : {},
  })
  task.child.stdin
    ?.on('error', () => {})
    .end(JSON.stringify({ solution, inputs: hidden.map((t) => t.input) }))
  let result
  try {
    result = JSON.parse((await task).stdout)
  } catch {
    // Killing the Docker client doesn't necessarily terminate its container.
    if (docker)
      await promisify(execFile)('docker', ['rm', '--force', name], { timeout: 5000 }).catch(
        () => {},
      )
    signal.throwIfAborted()
    throw new Problem('QuickJS 复测进程不可用，请检查运行环境后原样重试', 503)
  }
  if (result.error)
    return {
      passed: 0,
      error:
        result.error === 'timeout'
          ? '程序执行超时'
          : '程序执行失败，请检查语法、solve 函数与返回值',
    }
  const passed = hidden.filter((t, i) => {
    try {
      return correct(JSON.parse(result.outputs[i]), t.output)
    } catch {
      return false
    }
  }).length
  return { passed }
}
