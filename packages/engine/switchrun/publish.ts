import { compile, compress, toLevel, type Level } from './game.ts'
import { bind, judge, mapId } from './judge.ts'

// Only these map fields can cross the solver boundary.
export function solverMap(map: Level): Level {
  return toLevel(compile(map))
}

// Use the same proof and public field whitelist in the CLI, site builder and browser.
export function certify(level: Level, input: unknown) {
  const world = compile(level)
  const result = judge(world, input)
  if (!result.valid)
    throw new Error('第 ' + result.failureFrame + ' 帧 · ' + (result.error ?? '解法无效'))
  const map = { ...toLevel(world), referenceFrames: result.frames }
  const proof = bind(world, compress(result.history.slice(1).map((s) => s.input)))
  return { map, proof, id: mapId(world), warnings: result.warnings }
}
