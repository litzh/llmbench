import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ensure, slug } from '@llmbench/common'
import { match as runSwitchRunMatch } from '@llmbench/switchrun/tournament'
import { repository, repositoryPaths } from './paths.ts'

export function latestSwitchRunMapSet(repoRoot = repository.root) {
  const manifest = join(repositoryPaths(repoRoot).content, 'benchmarks/switchrun/map-sets.json')
  const sets = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>
  const keys = Object.keys(sets)
  ensure(keys.length > 0, 'switchrun/map-sets.json 中没有评测集')
  return keys.at(-1)!
}

export async function evaluateSwitchRun(opts: {
  solverPath: string
  signal?: AbortSignal
  name: string
  outDir: string
  mode?: 'docker' | 'local'
  mapSet?: string
  repoRoot?: string
}) {
  const repoRoot = opts.repoRoot ?? repository.root
  const mapSet = slug.parse(opts.mapSet ?? latestSwitchRunMapSet(repoRoot))
  const privateRoot = join(repositoryPaths(repoRoot).archive, 'switchrun/private', mapSet)
  ensure(existsSync(privateRoot), '找不到保密地图归档 ' + privateRoot)
  const args = [
    '--root',
    privateRoot,
    '--maps',
    'all',
    '--solver',
    resolve(opts.solverPath),
    '--name',
    opts.name,
    '--out',
    resolve(opts.outDir),
  ]
  const mode = opts.mode ?? 'docker'
  ensure(mode === 'docker' || mode === 'local', '复测沙箱只能选择 docker 或 local')
  if (mode === 'docker') args.push('--docker')
  const summary = await runSwitchRunMatch(args, opts.signal)
  return {
    mapSet,
    outDir: resolve(opts.outDir),
    resultsPath: join(resolve(opts.outDir), 'results.json'),
    replaysPath: join(resolve(opts.outDir), 'replays.json'),
    reportPath: join(resolve(opts.outDir), 'report.json'),
    summary,
  }
}
