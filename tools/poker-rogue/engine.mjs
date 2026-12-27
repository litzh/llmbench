import { readFileSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { POKER_ENGINE } from '@llmbench/engine/poker-suite'
import { installedEngine } from './build-engine.mjs'

// An override selects the game server. The host always uses the pinned Runner.
function enginePackage(value) {
  const external = value || process.env.ENGINE_ROOT
  const root = external ? resolve(external) : installedEngine()
  let pkg
  try {
    pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  } catch (cause) {
    throw Error(`无法读取引擎 ${POKER_ENGINE} 的 package.json：${root}`, { cause })
  }
  if (pkg?.version !== POKER_ENGINE)
    throw Error(`需要引擎 ${POKER_ENGINE}，实际版本为 ${pkg?.version ?? '未知'}：${root}`)
  return { root, pkg }
}

function entry(root, path) {
  if (path === undefined) return
  const file = typeof path === 'string' && resolve(root, path)
  if (!file || !file.startsWith(root + sep)) throw Error('引擎入口必须在引擎目录内：' + root)
  if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file
}

export function resolveEngine(value) {
  const { root, pkg } = enginePackage(value)
  const bin =
    typeof pkg.bin === 'string' && pkg.name === 'poker-rogue-engine'
      ? pkg.bin
      : pkg.bin?.['poker-rogue-engine']
  const server = entry(root, bin) ?? entry(root, 'src/server/index.ts')
  if (!server) throw Error(`引擎 ${POKER_ENGINE} 缺少 JSON Lines 服务入口：${root}`)
  return { root, version: pkg.version, server }
}

export const engineRoot = (value) => resolveEngine(value).root

// Only operators generating fixtures or auditing the catalog need the in-process API.
export async function engineApi(value) {
  const { root, pkg } = enginePackage(value)
  const main = pkg.exports?.['.']
  const exported = typeof main === 'string' ? main : (main?.import ?? main?.default)
  const api = entry(root, exported) ?? entry(root, 'src/index.ts')
  if (api) return import(pathToFileURL(api))

  // Legacy 0.1.0 trees predate the public module entry.
  const load = (name) => import(pathToFileURL(join(root, 'src', name + '.ts')))
  const { GameEnvironment } = await load('environment/index')
  const { catalog } = await load('environment/catalog')
  const { consumableTargets, createJokerInstance, getPlanetIdForHand } =
    await load('core/consumables')
  const { createRun } = await load('core/engine')
  const { getBaseAnteChips } = await load('core/pricing')
  return {
    GameEnvironment,
    catalog,
    consumableTargets,
    createJokerInstance,
    getPlanetIdForHand,
    createRun,
    getBaseAnteChips,
  }
}

// Let the Python replay exporter use exactly the same manifest and server.
if (process.argv[1] === import.meta.filename) {
  try {
    console.log(JSON.stringify(resolveEngine(process.argv[2])))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
