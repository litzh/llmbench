import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { check, readInput, run, save } from './check.ts'
import { VERSION } from './game.ts'
import { certify, solverMap, type TestMode } from './publish.ts'
import { kitFiles } from './kit.ts'

const usage = `npm run switchrun -- <命令>
  validate map.json [--preview map.svg]
  verify map.json solution.json [--trace frames.json] [--preview path.svg]
  publish-map map.json solution.json [--mode hidden|public] [--out 目录]
  kit creator [--out 目录]
  kit solver map.json [--solution 出题者解法.json] [--mode hidden|public] [--out 目录]
默认 hidden 隐藏参考成绩。public 仅公开出题者经复验的通关帧数。
输出目录须为新目录。默认写入 runs/switchrun 下的 published、creator 或 solver。`

// Only create fresh directories. An existing directory could contain a previous author's files.
function output(out: string | undefined, role: string) {
  const dir = resolve(out ?? join('runs', 'switchrun', role))
  mkdirSync(dirname(dir), { recursive: true })
  mkdirSync(dir, { mode: 0o700 })
  return dir
}

function confirm(mapPath: string, proofPath: string) {
  return certify(readInput(mapPath), readInput(proofPath))
}

function publish(mapPath: string, proofPath: string, mode: TestMode, out?: string) {
  const { map, proof, id, warnings } = confirm(mapPath, proofPath)
  const dir = output(out, 'published')
  const publicMap = join(dir, 'public', 'map.json')
  const privateSolution = join(dir, 'private', 'solution.json')
  mkdirSync(dirname(privateSolution), { mode: 0o700 })
  mkdirSync(dirname(publicMap))
  save(privateSolution, proof)
  const issued = solverMap(map, mode)
  save(publicMap, issued)
  return {
    valid: true,
    mapId: id,
    mode,
    referenceFrames: issued.referenceFrames,
    publicMap,
    privateSolution,
    warnings,
  }
}

function verifiedMap(path: string, proof?: string) {
  if (!proof) {
    if (basename(path) !== 'map.json' || basename(dirname(path)) !== 'public')
      throw new Error('请提供 publish-map 生成的 public/map.json，或通过 --solution 指定出题者解法')
    proof = resolve(dirname(path), '..', 'private', 'solution.json')
  }
  return confirm(path, proof).map
}

function kit(
  role: 'creator' | 'solver',
  out?: string,
  map?: ReturnType<typeof verifiedMap>,
  mode?: TestMode,
) {
  const dir = output(out, role)
  for (const [file, value] of Object.entries(kitFiles(role, map, mode))) {
    const path = join(dir, file)
    if (file.endsWith('/')) mkdirSync(path)
    else {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, value, { flag: 'wx' })
    }
  }
  return {
    valid: true,
    role,
    dir,
    version: VERSION,
    mode,
    referenceFrames: mode === 'public' ? map?.referenceFrames : undefined,
  }
}

function main(args: string[]) {
  if (args[0] === 'verify' || args[0] === 'validate') return check(args)
  const {
    positionals,
    values: { out, solution, mode },
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      solution: { type: 'string' },
      mode: { type: 'string' },
    },
  })
  const [cmd, first, second] = positionals
  if (mode != null && mode !== 'public' && mode !== 'hidden') throw new Error(usage)
  if (cmd === 'publish-map' && positionals.length === 3 && !solution)
    return publish(first, second, mode ?? 'hidden', out)
  if (cmd === 'kit') {
    if (first === 'creator' && positionals.length === 2 && !solution && !mode)
      return kit('creator', out)
    if (first === 'solver' && positionals.length === 3)
      return kit('solver', out, verifiedMap(second, solution), mode ?? 'hidden')
  }
  throw new Error(usage)
}

const args = process.argv.slice(2)
if (!args.length || args[0] === '--help') console.log(usage)
else run(() => main(args))
