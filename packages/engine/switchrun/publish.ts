import { compile, compress, toLevel, type Level } from './game.ts'
import { bind, judge, mapId } from './judge.ts'

export type TestMode = 'hidden' | 'public'

// Always project from the organizer's verified map. A hidden map omits the key entirely.
export function solverMap(map: Level, mode: TestMode = 'hidden'): Level {
  const level = toLevel(compile(map))
  if (mode === 'public') {
    if (!map.referenceFrames) throw new Error('公开参考成绩需要已验证的出题者解法')
    level.referenceFrames = map.referenceFrames
  }
  return level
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
