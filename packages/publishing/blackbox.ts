import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { repository } from './paths.ts'
import { blackboxBank } from '@llmbench/engine/blackbox'
import { registerPuzzles, type Puzzle } from '@llmbench/blackbox/puzzles'
import { canonical, ensure, sha } from '@llmbench/common'

function snapshot(p: Puzzle) {
  return {
    bank: blackboxBank([p]),
    parameters: p.parameters,
    features: [...p.tests, ...p.hidden, ...p.reserve].map(p.features),
  }
}

export const blackboxFolder = (repo = repository.root) =>
  join(repo, 'content/benchmarks/blackbox/puzzles')

export async function loadBlackbox(folder = blackboxFolder()) {
  const modules: Record<string, unknown> = {}
  const sources = new Map<string, string>()
  for (const file of readdirSync(folder).sort()) {
    if (!file.startsWith('.') && file.endsWith('.ts')) {
      const path = join(folder, file)
      const source = readFileSync(path, 'utf8')
      sources.set(file, source.replaceAll('\r\n', '\n'))
      // Retrying a rolled-back admission can reuse the same path in this process.
      const url = pathToFileURL(path)
      url.searchParams.set('version', createHash('sha256').update(source).digest('hex'))
      modules[file] = (await import(url.href)).default
    }
  }
  const puzzles = registerPuzzles(modules)
  const repeat = registerPuzzles(modules)
  const puzzleHashes: Record<string, string> = {}
  for (const [i, p] of puzzles.entries()) {
    const data = snapshot(p)
    ensure(
      canonical(data) === canonical(snapshot(repeat[i])),
      p.file + ' · 两次生成结果不一致，请检查随机性',
    )
    // Include the solver itself, even when edits leave the finite set of examples unchanged.
    const source = sources.get(p.file)!
    puzzleHashes[p.id] = await sha({ source, data })
  }
  return { puzzles, puzzleHashes, bank: blackboxBank(puzzles) }
}
