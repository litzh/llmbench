import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureBuilt } from 'poker-rogue-engine/build'

export function installedEngine() {
  ensureBuilt()
  return dirname(fileURLToPath(import.meta.resolve('poker-rogue-engine/package.json')))
}

if (process.argv[1] === import.meta.filename) installedEngine()
