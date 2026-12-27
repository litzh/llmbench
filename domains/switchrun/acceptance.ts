import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { decodeMapPackage, zipLimit } from 'switch/run/map-package'
import { layoutKey, type Card } from './arena.ts'
import { save } from 'switch/run/check'
import { card, readFolders, validId } from './designer/folders.ts'
import { compile, validate } from 'switch/run/game'
import { judge } from 'switch/run/judge'
import { designTargets, parseResults } from './league.ts'
import { checkUnlocked, defaultRoot, libraryRoot, outputPath } from './paths.ts'
import { calibrate, mapsFor } from './tournament.ts'

const protocol = 'switchrun-review-1'
const sha256 = (data: string) => createHash('sha256').update(data).digest('hex')

export const acceptanceUsage = `review --input 地图目录或单图.zip --out 新目录 [--id 单图编号]
    [--solvers public|private|all] [--root ${defaultRoot}] [--docker]
  admit --from 验收目录 --confirm [--id 单图编号] [--root ${defaultRoot}]
验收只校准候选图。review.json、report.json 留在本地，网页仅导入脱敏 results.json。
入库使用验收时的快照，省略 --id 将收录本批所有地图。`

function candidates(input: string, id?: string) {
  const stat = lstatSync(input)
  if (stat.isSymbolicLink()) throw new Error('请提供普通 ZIP 文件或地图目录，不能使用符号链接')
  if (stat.isFile() && /\.zip$/i.test(input)) {
    if (stat.size > zipLimit) throw new Error('单图 ZIP 文件不得超过 512 KiB')
    const key = validId(id ?? basename(input).slice(0, -4))
    const { map, solution } = decodeMapPackage(readFileSync(input))
    return [card(key, map, solution)]
  }
  return readFolders(input, id)
}

function checkLibrary(root: string, cards: Card[]) {
  const existing = mapsFor(root, 'all', true)
  const ids = new Set(existing.map(({ id }) => id))
  const layouts = new Set(existing.map(({ map }) => layoutKey(map)))
  for (const { id, map } of cards) {
    if (ids.has(id)) throw new Error(id + ' 地图编号重复')
    const layout = layoutKey(map)
    if (layouts.has(layout)) throw new Error(id + ' 与公开库、保密库或本批地图布局重复')
    ids.add(id)
    layouts.add(layout)
  }
}

function readFile(dir: string, name: string) {
  const path = join(dir, name)
  if (!lstatSync(path).isFile()) throw new Error('验收文件需为普通文件 ' + name)
  return readFileSync(path, 'utf8')
}

export async function review(args: string[]) {
  const {
    input,
    id,
    out: destination,
    root: library = defaultRoot,
    solvers = 'public',
    docker,
  } = parseArgs({
    args,
    options: {
      input: { type: 'string' },
      id: { type: 'string' },
      out: { type: 'string' },
      root: { type: 'string' },
      solvers: { type: 'string' },
      docker: { type: 'boolean' },
    },
  }).values
  if (!input || !destination || !library || !['public', 'private', 'all'].includes(solvers))
    throw new Error(acceptanceUsage)
  const root = libraryRoot(library)
  const out = outputPath(root, destination)
  checkUnlocked(root)
  const cards = candidates(resolve(input), id)
  checkLibrary(root, cards)
  await calibrate(cards, root, solvers, out, docker)
  const raw = readFile(out, 'results.json')
  const results = parseResults(JSON.parse(raw))
  const targets = designTargets(results)
  const maps = cards.map(({ map, id, author }, i) => {
    const { frames, warnings } = judge(compile(map), author)
    return {
      id,
      alias: results.maps[i].id,
      frames,
      cost: validate(map).cost,
      warnings,
      ...(targets?.[i] ?? { defeated: null, targetMet: null }),
    }
  })
  // The normal local match report already contains the canonical maps and bound proofs.
  // A completed review pins those exact bytes. This checks accidental edits, not authorship.
  save(
    join(out, 'review.json'),
    {
      protocol,
      root,
      reportHash: sha256(readFile(out, 'report.json')),
      resultsHash: sha256(raw),
      maps,
    },
    0o600,
  )
  return { valid: true, out: destination, maps }
}

export function admit(args: string[]) {
  const {
    from,
    id,
    root: library = defaultRoot,
    confirm,
  } = parseArgs({
    args,
    options: {
      from: { type: 'string' },
      id: { type: 'string' },
      root: { type: 'string' },
      confirm: { type: 'boolean' },
    },
  }).values
  if (!from || !library || !confirm) throw new Error(acceptanceUsage)
  const root = libraryRoot(library)
  if (id !== undefined) validId(id)
  if (!lstatSync(from).isDirectory()) throw new Error('请提供本地验收目录')
  const snapshot = JSON.parse(readFile(from, 'review.json'))
  if (snapshot?.protocol !== protocol || snapshot.root !== root)
    throw new Error('请使用验收时的保密库和验收目录')
  const report = readFile(from, 'report.json')
  if (
    snapshot.reportHash !== sha256(report) ||
    snapshot.resultsHash !== sha256(readFile(from, 'results.json'))
  )
    throw new Error('验收文件已改变，请重新验收')
  const { maps } = JSON.parse(report) as { maps: Card[] }
  const selected = maps.filter((m) => id === undefined || id === m.id)
  if (!selected.length) throw new Error('验收报告中无此地图')
  const cards = selected.map((m) => card(validId(m.id), m.map, m.author))
  // Exclusive staging serializes the duplicate check and publication across admissions.
  const dir = join(root, 'maps')
  const stage = join(root, '.admit')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  try {
    mkdirSync(stage, { mode: 0o700 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') checkUnlocked(root)
    throw error
  }
  const added: string[] = []
  let preserve = false
  try {
    checkLibrary(root, cards)
    // After interruption, reconcile these IDs against maps/ and the original review.
    save(
      join(stage, 'manifest.json'),
      {
        pid: process.pid,
        startedAt: new Date().toISOString(),
        from: resolve(from),
        ids: cards.map(({ id }) => id),
      },
      0o600,
    )
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    for (const { id, map, author } of cards) {
      const folder = join(stage, id)
      mkdirSync(folder, { mode: 0o700 })
      // Compact JSON keeps even a 3,600-segment proof below the per-file size limit.
      for (const [name, data] of [
        ['map.json', map],
        ['solution.json', author],
      ] as const)
        writeFileSync(join(folder, name), JSON.stringify(data) + '\n', { flag: 'wx', mode: 0o600 })
    }
    for (const { id } of cards) {
      renameSync(join(stage, id), join(dir, id))
      added.push(id)
    }
  } catch (error) {
    const failed: string[] = []
    const errors = [error]
    for (const id of added) {
      try {
        renameSync(join(dir, id), join(stage, id))
      } catch (rollback) {
        failed.push(id)
        errors.push(rollback)
      }
    }
    if (failed.length) {
      preserve = true
      throw new AggregateError(
        errors,
        '入库失败（' +
          (error as Error).message +
          '），以下地图未能回滚：' +
          failed.join('、') +
          '。已保留 ' +
          stage +
          '，请对照 manifest.json 与 maps/ 核实后恢复。',
      )
    }
    throw error
  } finally {
    if (!preserve) rmSync(stage, { recursive: true, force: true })
  }
  return { valid: true, added }
}
