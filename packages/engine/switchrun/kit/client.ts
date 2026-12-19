import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { execute } from './execute.ts'
import type { Level } from './types.ts'

export function readSolver(path: string) {
  const file = lstatSync(path)
  if (!path.endsWith('.ts') || !file.isFile() || !file.size || file.size > 512 * 1024)
    throw Error('请提供 1 字节至 512 KiB 的单个 TypeScript 文件')
  return new TextDecoder('utf8', { fatal: true }).decode(readFileSync(path))
}

// The worker gets one public map on stdin, with no connection file or inherited environment.
export async function run(source: string, map: Level, debug = false) {
  const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'switchrun-dev-'))
  try {
    mkdirSync(join(cwd, 'submission'))
    writeFileSync(join(cwd, 'package.json'), '{"type":"module"}')
    writeFileSync(join(cwd, 'submission/solver.ts'), source)
    copyFileSync(new URL('runner-worker.mjs', import.meta.url), join(cwd, 'runner-worker.mjs'))
    return await execute(cwd, map, 30_000, {
      onDiagnostic: debug
        ? (tail) => {
            const text = stripVTControlCharacters(tail).replace(/[^\P{Cc}\n\t]/gu, '')
            console.error('[求解器日志] ' + text.trimEnd())
          }
        : undefined,
    })
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
