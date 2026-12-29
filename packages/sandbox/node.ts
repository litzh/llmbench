import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { defaultImage } from './images.ts'

const exec = promisify(execFile)

// Only the host supplies this policy. Entrypoints and program arguments are
// separate argv values, never additional Docker flags or shell commands.
type Container = {
  image?: string
  memory: '256m' | '512m' | '1g'
  pids?: number
  ipc?: 'none' | 'private'
  workdir?: string
  mounts?: [source: string, destination: string][]
  tempDir?: boolean
  env?: Record<string, string>
  entrypoint?: string
  args: string[]
}
type Limits = { timeout: number; maxBuffer: number }

// Docker parses --mount as CSV. Quote the whole field, including the key.
function field(value: string) {
  return /[,"\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value
}

function command(spec: Container) {
  const flags = [
    '--interactive',
    '--pull=never',
    '--network=none',
    '--read-only',
    '--cpus=1',
    '--pids-limit=' + (spec.pids ?? 64),
    '--memory=' + spec.memory,
    '--memory-swap=' + spec.memory,
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--user=65534:65534',
    '--log-driver=none',
    '--ipc=' + (spec.ipc ?? 'none'),
  ]
  if (spec.workdir) flags.push('--workdir=' + spec.workdir)
  if (spec.tempDir) flags.push('--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m')
  for (const [key, value] of Object.entries(spec.env ?? {}))
    flags.push('--env=' + key + '=' + value)
  for (const [src, dst] of spec.mounts ?? [])
    flags.push('--mount=type=bind,' + field('src=' + src) + ',' + field('dst=' + dst) + ',readonly')
  if (spec.entrypoint) flags.push('--entrypoint=' + spec.entrypoint)
  return [...flags, '--', spec.image ?? defaultImage, ...spec.args]
}

async function docker(args: string[], { timeout, maxBuffer }: Limits) {
  const { stdout } = await exec('docker', args, { timeout, maxBuffer, killSignal: 'SIGKILL' })
  return stdout.trim()
}

// A killed CLI can leave its container alive. Cancellation and normal teardown
// must wait for the same removal before the host releases any mounted files.
function removal(id: string, limits: Limits) {
  let pending: Promise<string> | undefined
  return () => (pending ??= docker(['rm', '--force', id], limits))
}

// Short-lived or synchronous launchers use docker run --rm. If the attached
// process fails, clean up by name even when no container ID was returned.
export function disposableContainer(label: string, spec: Container, limits: Limits) {
  const name = 'llmbench-' + label + '-' + randomUUID()
  const remove = removal(name, limits)
  return {
    name,
    args: ['run', '--rm', '--name=' + name, ...command(spec)],
    async cleanup() {
      try {
        await remove()
      } catch (error) {
        if (!(error instanceof Error && error.message.includes('No such container'))) throw error
      }
    },
  }
}

type AttachOptions<T> = Limits & {
  signal?: AbortSignal
  stdin?: boolean
  failure?: (phase: 'create' | 'id' | 'remove') => Error
  describe?: (result: T) => string
}

// For runners which manage their own protocol, create the container first and
// let the host attach via spawn, execFile, or the runner's process adapter.
export async function withContainer<T>(
  spec: Container,
  options: AttachOptions<T>,
  run: (startArgs: string[]) => Promise<T>,
): Promise<T> {
  const { signal, failure } = options
  signal?.throwIfAborted()
  // Do not cancel create halfway through reading the container ID.
  let id: string
  try {
    id = await docker(['create', ...command(spec)], options)
  } catch (error) {
    throw failure?.('create') ?? error
  }
  if (!/^[0-9a-f]{64}$/.test(id)) throw failure?.('id') ?? Error('Docker 未返回有效的容器 ID')
  const remove = removal(id, options)
  const stop = () => void remove().catch(() => {})
  signal?.addEventListener('abort', stop, { once: true })
  const start = async () => {
    signal?.throwIfAborted()
    return run(['start', '--attach', ...(options.stdin === false ? [] : ['--interactive']), id])
  }
  const outcome = await start().then(
    (result) => ({ result }),
    (error: unknown) => ({ error }),
  )
  signal?.removeEventListener('abort', stop)
  try {
    await remove()
  } catch (cleanup) {
    if (failure) throw failure('remove')
    const message = 'Docker 容器清理失败，请检查 ' + id
    if ('error' in outcome) {
      const error = outcome.error
      const detail = error instanceof Error ? error.message : String(error)
      throw new AggregateError([error, cleanup], detail + '。' + message)
    }
    const detail = options.describe?.(outcome.result)
    throw new Error(detail ? message + '。' + detail : message, {
      cause: { cleanup, result: outcome.result },
    })
  }
  signal?.throwIfAborted()
  if ('error' in outcome) throw outcome.error
  return outcome.result
}
