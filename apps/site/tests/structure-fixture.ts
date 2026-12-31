import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { repository } from '@llmbench/publishing/paths'

// Read the sources, independently of the site catalog being exercised. Adding
// a new structure should not require updating fixture counts across the UI.
const root = join(repository.content, 'questions')
const file = (id: string) => join(root, id, 'structure.json')
export const structureIds = readdirSync(root)
  .filter((id) => existsSync(file(id)))
  .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
export const withTag = (tag: string) =>
  structureIds.filter((id) => JSON.parse(readFileSync(file(id), 'utf8')).tags.includes(tag))
export const shortIds = withTag('短结构')
