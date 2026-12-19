import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { compile, validate, type Level } from './game.ts'
import { judge, mapId } from './judge.ts'
import { preview } from './sdk.ts'

export function readInput(path: string) {
  const limit = 128 * 1024
  const invalid = '需要不超过 128 KiB 的普通 JSON 文件'
  if (!lstatSync(path).isFile()) throw new Error(invalid)
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > limit) throw new Error(invalid)
    // Bound the read even if another process appends to the file after fstat.
    const buffer = Buffer.alloc(stat.size + 1)
    let size = 0
    while (size < buffer.length) {
      const n = readSync(fd, buffer, size, buffer.length - size, null)
      if (!n) break
      size += n
    }
    if (size !== stat.size) throw new Error('读取时文件发生变化，请重试')
    return JSON.parse(buffer.toString('utf8', 0, size))
  } finally {
    closeSync(fd)
  }
}

export function save(path: string, content: unknown, mode?: number) {
  const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2)
  writeFileSync(path, text + '\n', { flag: 'wx', mode })
}

export function check(args: string[]) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: { preview: { type: 'string' }, trace: { type: 'string' } },
  })
  const [command, path, solution] = positionals
  if (
    !(command === 'validate' && positionals.length === 2 && !values.trace) &&
    !(command === 'verify' && positionals.length === 3)
  )
    throw new Error(
      '请使用 validate map.json [--preview map.svg] 或 verify map.json solution.json [--trace frames.json] [--preview path.svg]',
    )
  const map: Level = readInput(path)
  const diagnostic = validate(map)
  if (diagnostic.errors.length) return { valid: false, ...diagnostic }
  const world = compile(map)
  const info = { mapId: mapId(world), name: world.name, cost: diagnostic.cost }
  if (command === 'validate') {
    if (values.preview) save(values.preview, preview(map))
    return { ...info, valid: true, ...diagnostic }
  }
  const { history, ...report } = judge(world, readInput(solution))
  if (values.preview) save(values.preview, preview(map, history))
  if (values.trace) save(values.trace, history)
  return { ...info, ...report }
}

export function run(fn: () => { valid: boolean }) {
  try {
    const result = fn()
    console.log(JSON.stringify(result))
    if (!result.valid) process.exitCode = 1
  } catch (error) {
    console.error(JSON.stringify({ valid: false, error: (error as Error).message }))
    process.exitCode = 1
  }
}

if (
  process.argv[1] &&
  process.argv[1] !== '-' &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
  run(() => check(process.argv.slice(2)))
