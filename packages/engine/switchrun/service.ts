import { randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { developmentDeck } from './development.ts'
import { compile, toLevel } from './game.ts'
import { judge, mapId } from './judge.ts'
import { kitFiles } from './kit.ts'
import { validMoves } from './kit/execute.ts'
import {
  contains,
  defaultRoot,
  defaultWorkspace,
  locations,
  overlaps,
  physicalPath,
  repo,
} from './paths.ts'

const connection = '.switchrun-dev.json'
const token = z.string().regex(/^[0-9a-f]{64}$/)
const request = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('status'), token }),
  z.strictObject({ op: z.literal('maps'), token }),
  z.strictObject({ op: z.literal('verify'), token, id: z.string(), moves: z.unknown() }),
])
const rejected = {
  type: 'error',
  message: '开发凭据或请求无效，请检查连接配置、地图编号和操作序列',
}

// Only trusted organizer input determines the kit location. Never traverse directories
// supplied by a request, or read the contents of a participant's submission.
function prepare(workspace: string) {
  const root = physicalPath(workspace)
  const libraries = locations(defaultRoot)
  // In-repo workspaces belong under runs/.
  const conflicts = (path: string) =>
    contains(path, repo) ||
    (contains(repo, path) && !contains(join(repo, 'runs'), path)) ||
    libraries.some((dir) => overlaps(dir, path))
  if (
    conflicts(workspace) ||
    conflicts(root) ||
    lstatSync(workspace, { throwIfNoEntry: false })?.isSymbolicLink()
  )
    throw Error('请使用与源码、题库分开的独立工作目录')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (!lstatSync(root).isDirectory() || conflicts(realpathSync(root)))
    throw Error('请使用与源码、题库分开的独立工作目录')

  const existing = readdirSync(root)
  if (
    !existing.includes('TASK.md') &&
    existing.some((name) => !['submission', '.DS_Store'].includes(name))
  )
    throw Error('工作目录需要为空或包含当前版本任务包')
  const dirs = ['examples', 'submission'].map((name) => join(root, name))
  for (const dir of dirs) {
    const stat = lstatSync(dir, { throwIfNoEntry: false })
    if (stat && !stat.isDirectory()) throw Error('任务目录不能是符号链接')
  }
  // Check the entire package before filling in missing files on restart.
  const missing = new Map<string, string>()
  for (const [name, body] of Object.entries(kitFiles())) {
    if (name.endsWith('/')) continue
    const path = join(root, name)
    const file = lstatSync(path, { throwIfNoEntry: false })
    if (!file) missing.set(path, body)
    else if (
      !file.isFile() ||
      file.size !== Buffer.byteLength(body) ||
      readFileSync(path, 'utf8') !== body
    )
      throw Error('任务文件与当前版本不一致，请另选独立工作目录')
  }
  for (const dir of dirs) mkdirSync(dir, { recursive: true })
  for (const [path, body] of missing) writeFileSync(path, body, { flag: 'wx' })
  return join(root, connection)
}

function handler(secret: string) {
  // Discard every private field before handling the first connection.
  const maps = developmentDeck().map(({ id, map }) => ({ id, map: toLevel(compile(map)) }))
  const worlds = new Map(maps.map(({ id, map }) => [id, compile(map)]))
  let checks = 0
  return (payload: unknown) => {
    const req = request.safeParse(payload)
    if (!req.success || !timingSafeEqual(Buffer.from(req.data.token), Buffer.from(secret)))
      return rejected
    if (req.data.op === 'status') return { type: 'status', ids: [...worlds.keys()], checks }
    if (req.data.op === 'maps') return { type: 'maps', maps }
    const { id, moves } = req.data
    const world = worlds.get(id)
    if (!world || !validMoves(moves)) return rejected
    checks++
    const { valid, frames, error, history } = judge(world, moves)
    const status = valid ? 'ok' : moves.length ? 'invalid' : 'unsolved'
    return {
      type: 'result',
      status,
      frames,
      error: moves.length ? error : '未找到解法',
      mapId: mapId(world),
      history,
    }
  }
}

// One bounded JSON line per connection. No incremental simulation or saved player state.
function receive(socket: Socket, respond: ReturnType<typeof handler>) {
  let size = 0
  const chunks: Buffer[] = []
  socket.on('error', () => socket.destroy())
  socket.setTimeout(5000, () => socket.destroy())
  socket.on('data', (chunk: Buffer) => {
    if (socket.writableEnded) return
    size += chunk.length
    if (size > 64 * 1024) return socket.end(JSON.stringify(rejected) + '\n')
    chunks.push(chunk)
    if (!chunk.includes(10)) return
    try {
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      socket.end(JSON.stringify(respond(data)) + '\n')
    } catch {
      // Never disclose server paths, parser diagnostics or submitted content.
      socket.end(JSON.stringify(rejected) + '\n')
    }
  })
}

export async function serve(args: string[]) {
  const { values } = parseArgs({
    args,
    options: { workspace: { type: 'string' }, model: { type: 'string' } },
  })
  const model = values.model ?? 'local'
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(model)) throw Error('模型编号无效')
  const workspace = resolve(values.workspace ?? defaultWorkspace)
  const config = prepare(workspace)
  const secret = randomBytes(32).toString('hex')
  const respond = handler(secret)
  const server = createServer((socket) => receive(socket, respond))
  server.maxConnections = 32
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const temp = config + '.' + randomBytes(10).toString('hex')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('开发服务未能监听本机端口')
    const { port } = address
    writeFileSync(temp, JSON.stringify({ port, token: secret }) + '\n', { flag: 'wx', mode: 0o600 })
    const published = lstatSync(temp)
    renameSync(temp, config)
    const stop = () => server.close()
    function cleanup() {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
      process.off('exit', cleanup)
      // A new server may already have rotated the credential in this workspace.
      const file = lstatSync(config, { throwIfNoEntry: false })
      if (file?.dev === published.dev && file.ino === published.ino) rmSync(config, { force: true })
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    process.once('exit', cleanup)
    server.once('close', cleanup)
    console.log(JSON.stringify({ model, workspace, config, port }))
  } catch (error) {
    server.close()
    rmSync(temp, { force: true })
    throw error
  }
}
