import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The pinned source archive has no dist, and Node won't strip TS in node_modules.
export function installedEngine() {
  let root
  try {
    root = dirname(fileURLToPath(import.meta.resolve('poker-rogue-engine/package.json')))
  } catch (cause) {
    throw Error('未安装 Poker 引擎，请在 LLMBench 根目录运行 npm ci --ignore-scripts', { cause })
  }
  const dist = join(root, 'dist')
  const ready = () =>
    ['index.js', 'index.d.ts', 'server/index.js'].every((file) => existsSync(join(dist, file)))
  if (ready()) return root

  // Publish all outputs together when multiple runners start after a fresh npm ci.
  const temp = mkdtempSync(join(root, '.dist-'))
  try {
    const tsc = fileURLToPath(import.meta.resolve('typescript/bin/tsc'))
    execFileSync(process.execPath, [tsc, '-p', root, '--outDir', temp], {
      stdio: ['ignore', 2, 2],
    })
    try {
      renameSync(temp, dist)
    } catch (error) {
      if (!ready()) throw error
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
  return root
}

if (process.argv[1] === import.meta.filename) installedEngine()
