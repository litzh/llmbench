import { readFileSync } from 'node:fs'
import type { Catalog } from './data'
export const catalog: Catalog = JSON.parse(readFileSync('public/data/catalog.json', 'utf8'))
if (catalog.version !== 2) throw new Error('请更新网站数据契约')
