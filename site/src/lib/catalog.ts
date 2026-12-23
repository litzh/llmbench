import { readFileSync } from 'node:fs'
import type { Catalog } from './data'
import { formatModel } from './model'

// The CLI replaces public/data while the dev server may still be running.
// Read the hashes alongside each render so they match the latest question files.
export function loadCatalog(): Catalog {
  const catalog: Catalog = JSON.parse(readFileSync('public/data/catalog.json', 'utf8'))
  if (catalog.version !== 1) throw new Error('请更新网站数据契约')
  // Only the site's view of a run includes its effort in the display name.
  for (const benchmark of catalog.benchmarks)
    for (const run of benchmark.runs)
      run.name = formatModel(run.name, run.effort || run.config?.effort)
  return catalog
}
