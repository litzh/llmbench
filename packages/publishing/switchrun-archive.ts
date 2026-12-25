import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { readSolver } from '@llmbench/engine/switchrun/kit/client'
import { archiveRoot, physicalPath, repo } from '@llmbench/engine/switchrun/paths'
import { redactResults } from '@llmbench/engine/switchrun/tournament'
import { runId } from './run.ts'

export const archiveUsage = 'archive --from 正式复测目录 --solver 冻结源码.ts [--id 提交编号]'

// Organizer-only step. The site builder never needs the archive or the full match report.
export function archiveSolver(args: string[], root = repo, verifyExisting = false) {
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
  if (verifyExisting) {
    if (
      physicalPath(dir) !== dir ||
      readFileSync(join(dir, 'solver.ts'), 'utf8') !== source ||
      readFileSync(join(dir, 'solver.sha256'), 'utf8').trimEnd() !== digest + '  solver.ts'
    )
      throw Error('已归档的求解器与本次提交不同，请使用新的实验 ID')
    return { id, dir, digest }
  }
  mkdirSync(dir)
  try {
    writeFileSync(join(dir, 'solver.ts'), source, { flag: 'wx' })
    writeFileSync(join(dir, 'solver.sha256'), digest + '  solver.ts\n', { flag: 'wx' })
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
  return { id, dir, digest }
}
