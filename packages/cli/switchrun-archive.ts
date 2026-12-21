import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { readSolver } from '../engine/switchrun/kit/client.ts'
import { archiveRoot, physicalPath, repo } from '../engine/switchrun/paths.ts'
import { redactResults } from '../engine/switchrun/tournament.ts'
import { runId } from './run.ts'

export const archiveUsage = 'archive --from 正式复测目录 --solver 冻结源码.ts [--id 提交编号]'

// Organizer-only step. The site builder never needs the archive or the full match report.
export function archiveSolver(args: string[], root = repo) {
  const { values } = parseArgs({
    args,
    options: { from: { type: 'string' }, solver: { type: 'string' }, id: { type: 'string' } },
  })
  if (!values.from || !values.solver) throw Error(archiveUsage)
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
  const report = read(join(values.from, 'report.json'))
  const results = redactResults(report)
  const [player] = results.solvers
  const source = readSolver(values.solver)
  const digest = createHash('sha256').update(source).digest('hex')
  if (
    results.solvers.length !== 1 ||
    player.pool !== 'public' ||
    !isDeepStrictEqual(report.solvers, [{ ...player, digest }])
  )
    throw Error('求解器或源码摘要与单人正式复测报告不符')

  const id = runId.parse(values.id ?? player.id)
  const registered = join(root, 'content/benchmarks/switchrun/runs', id, 'results.json')
  if (!isDeepStrictEqual(read(registered), results)) throw Error('收录成绩与复测结果不符')
  const base = join(root, archiveRoot)
  if (physicalPath(base) !== base) throw Error('归档目录不能是符号链接')
  mkdirSync(base, { recursive: true })
  const dir = join(base, id)
  mkdirSync(dir) // Refuse to overwrite any previous submission, including a symlink.
  writeFileSync(join(dir, 'solver.ts'), source, { flag: 'wx' })
  writeFileSync(join(dir, 'solver.sha256'), digest + '  solver.ts\n', { flag: 'wx' })
  return { id, dir, digest }
}
