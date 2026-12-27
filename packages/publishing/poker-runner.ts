import { execFile } from 'node:child_process'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { unzipSync, zipSync } from 'fflate'
import { Problem, type Context } from '@llmbench/engine/project'

import { start, parseManifest, type Launch, type Policy } from 'poker-rogue-engine/runner'

export const image = process.env.POKER_AGENT_IMAGE || 'node:24-slim'
const exec = promisify(execFile)
type Run<T> = (launch: Launch) => Promise<T>
export type Submission = {
  name: string
  withPolicy: <T>(run: Run<T>) => Promise<T>
  check: (kit: Record<string, Uint8Array>) => Promise<string[]>
}

// Directory submissions from the CLI pass through the same ZIP validator and
// private staging directory as uploads. Do not follow links into other data.
export function packSubmission(dir: string) {
  const files: Record<string, Uint8Array> = Object.create(null)
  let size = 0
  let count = 0
  function visit(folder: string, prefix: string, depth: number) {
    if (!lstatSync(folder).isDirectory() || depth > 12) throw new Problem('策略目录无效或嵌套过深')
    for (const name of readdirSync(folder).sort()) {
      const entry = prefix + name
      if (name.startsWith('.') || name === '__proto__' || entry.length > 240 || ++count > 256)
        throw new Problem('策略目录禁止隐藏文件，最多 256 项，路径不得超过 240 字符')
      const path = join(folder, name)
      const stat = lstatSync(path)
      if (stat.isDirectory()) visit(path, entry + '/', depth + 1)
      else {
        if (!stat.isFile()) throw new Problem('策略目录只允许普通文件，不允许符号链接')
        if ((size += stat.size) > 12 * 1024 * 1024) throw new Problem('策略目录超过 12 MiB')
        files[entry] = readFileSync(path)
      }
    }
  }
  visit(dir, '', 1)
  return Buffer.from(zipSync(files, { mtime: new Date(2000, 0, 1), level: 6 }))
}

function unpack(bytes: Buffer) {
  if (bytes.length > 4 * 1024 * 1024) throw new Problem('策略 ZIP 不能超过 4 MiB')
  const sizes = new Map<string, number>()
  let total = 0
  let compressed = 0
  try {
    const files = unzipSync(bytes, {
      filter({ name, originalSize, size }) {
        const folder = name.endsWith('/')
        const parts = (folder ? name.slice(0, -1) : name).split('/')
        if (
          parts.length > 12 ||
          name.length > 240 ||
          parts.some(
            (p) => !p || p.startsWith('.') || p === '__proto__' || /[\\:\x00-\x1f]/u.test(p),
          )
        )
          throw new Problem('ZIP 只能包含普通文件，禁止隐藏目录和路径跳转')
        const key = name.normalize('NFC').toLowerCase()
        if (
          sizes.has(key) ||
          sizes.size >= 256 ||
          (compressed += size) > bytes.length ||
          (total += originalSize) > 12 * 1024 * 1024
        )
          throw new Problem('ZIP 不能重名，最多 256 项，解压后不超过 12 MiB')
        sizes.set(key, originalSize)
        return !folder
      },
    })
    for (const [name, body] of Object.entries(files)) {
      if (body.length !== sizes.get(name.normalize('NFC').toLowerCase()))
        throw new Problem('ZIP 内容长度错误')
      const parts = name.split('/')
      parts.pop()
      while (parts.length) {
        if (Object.hasOwn(files, parts.join('/'))) throw new Problem('ZIP 文件与目录冲突')
        parts.pop()
      }
    }
    if (!files['agent.json']) throw new Problem('请将 agent.json 与程序文件打包在 ZIP 根目录')
    const manifest: { name: string; command: string[] } = parseManifest(
      JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(files['agent.json'])),
    )
    return { files, ...manifest }
  } catch (error) {
    if (error instanceof Problem) throw error
    throw new Problem('请检查 ZIP 与 agent.json 中的 name 和 command')
  }
}

async function docker(args: string[]) {
  try {
    const { stdout } = await exec('docker', args, {
      timeout: 15000,
      maxBuffer: 64 * 1024,
      killSignal: 'SIGKILL',
    })
    return stdout.trim()
  } catch {
    throw new Problem(
      '无法' +
        (args[0] === 'create' ? '创建' : '清理') +
        '策略容器，请检查 Docker、工作目录挂载和本地镜像 ' +
        image,
      503,
    )
  }
}

function mount(dir: string, dst: string) {
  return '--mount=type=bind,"src=' + dir.replaceAll('"', '""') + '",dst=' + dst + ',readonly'
}
async function createContainer(dir: string, command: string[], checker?: string) {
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
    '--security-opt=no-new-privileges',
    '--cap-drop=ALL',
    '--user=65534:65534',
    '--log-driver=none',
    '--ipc=none',
    '--workdir=/submission',
    '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m',
    '--env=HOME=/tmp',
    '--env=UV_OFFLINE=1',
    '--env=PYTHONDONTWRITEBYTECODE=1',
    '--env=PYTHONUNBUFFERED=1',
    mount(dir, '/submission'),
    ...(checker ? [mount(checker, '/checker')] : []),
    '--entrypoint=' + command[0],
    '--',
    image,
    ...command.slice(1),
  ])
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Problem('Docker 未返回有效的策略容器编号', 503)
  return id
}

function stage(dir: string, files: Record<string, Uint8Array>) {
  mkdirSync(dir)
  chmodSync(dir, 0o755)
  for (const [file, body] of Object.entries(files)) {
    const path = join(dir, file)
    mkdirSync(dirname(path), { recursive: true })
    for (let parent = dirname(path); parent !== dir; parent = dirname(parent))
      chmodSync(parent, 0o755)
    writeFileSync(path, body, { flag: 'wx' })
    chmodSync(path, 0o644)
  }
}

// Mount only fresh copies of the submission and public fixtures. Never run
// an uploaded command on the host, even when the Docker daemon is unavailable.
export async function withSubmission<T>(
  ctx: Pick<Context, 'mode' | 'dir' | 'signal'>,
  bytes: Buffer,
  demo: Uint8Array,
  callback: (s: Submission) => Promise<T>,
) {
  const { files, name, command } = unpack(bytes)
  if (ctx.mode !== 'docker' && (!bytes.equals(demo) || ctx.mode !== 'local'))
    throw new Problem('本机模式只允许原样测试示例，其他策略须在 Docker 模式运行', 403)
  const root = mkdtempSync(join(realpathSync(ctx.dir), 'poker-'))
  const dir = join(root, 'submission')
  try {
    stage(dir, files)
    async function check(kit: Record<string, Uint8Array>) {
      const { signal } = ctx
      signal.throwIfAborted()
      const checker = join(root, 'checker')
      stage(
        checker,
        Object.fromEntries(
          ['check.mjs', 'process.mjs', 'fixtures/scenes.json'].map((file) => [file, kit[file]]),
        ),
      )
      const id =
        ctx.mode === 'docker'
          ? await createContainer(dir, ['node', '/checker/check.mjs', '/submission'], checker)
          : undefined
      try {
        const { stdout } = await exec(
          id ? 'docker' : process.execPath,
          id ? ['start', '--attach', id] : [join(checker, 'check.mjs'), dir],
          { signal, timeout: 30000, maxBuffer: 65536, killSignal: 'SIGKILL' },
        )
        const messages = stdout.trim().split('\n').slice(0, 2)
        if (!messages[0]?.startsWith('阶段样例通过') || !messages[1]?.startsWith('背面牌样例通过'))
          throw Error()
        return messages
      } catch (e) {
        signal.throwIfAborted()
        const reason = String((e as { stderr?: string }).stderr)
          .trim()
          .split('\n')
          .at(-1)
        throw new Problem(
          reason && /^(阶段|背面牌)样例第/.test(reason)
            ? reason.slice(0, 300)
            : '协议检查失败，请检查提交和运行环境',
          422,
        )
      } finally {
        if (id) await docker(['rm', '--force', id])
      }
    }
    async function withPolicy<R>(run: Run<R>) {
      const { signal } = ctx
      signal.throwIfAborted()
      const id = ctx.mode === 'docker' ? await createContainer(dir, command) : undefined
      let policy: Policy | undefined
      const stop = () => policy?.stop()
      signal.addEventListener('abort', stop, { once: true })
      try {
        signal.throwIfAborted()
        const result = await run(() => {
          signal.throwIfAborted()
          // The game deliberately clears the child environment. Keep the Docker
          // CLI on the same daemon that created the container, without passing
          // any host variables into the submitted program.
          const endpoint = process.env.DOCKER_CONTEXT
            ? ['--context', process.env.DOCKER_CONTEXT]
            : process.env.DOCKER_HOST
              ? ['--host', process.env.DOCKER_HOST]
              : []
          policy = start(
            id
              ? ['docker', ...endpoint, 'start', '--attach', '--interactive', id]
              : [process.execPath, 'main.mjs'],
            dir,
          )
          return policy
        })
        signal.throwIfAborted()
        return result
      } finally {
        signal.removeEventListener('abort', stop)
        // Killing the attached Docker CLI alone leaves the policy running.
        if (id) await docker(['rm', '--force', id])
      }
    }
    return await callback({ name, withPolicy, check })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
