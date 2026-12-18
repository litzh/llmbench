import { readFileSync } from 'node:fs'
import type { Catalog } from './data'

// The CLI replaces public/data while the dev server may still be running.
// Read the hashes alongside each render so they match the latest question files.
export function loadCatalog(): Catalog {
  const catalog = JSON.parse(readFileSync('public/data/catalog.json', 'utf8'))
  if (catalog.version !== 2) throw new Error('请更新网站数据契约')
  return catalog
}
