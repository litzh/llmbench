import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { ensure, slug } from '@llmbench/common'
import { repository, repositoryPaths } from './paths.ts'

const defaultRoot = repository.root
const model = z.strictObject({
  name: z.string().trim().min(1),
  example: z.boolean().default(false),
})
export function modelRegistry(content: string) {
  const folder = join(content, 'models')
  const models = new Map<string, z.infer<typeof model> & { id: string }>()
  for (const file of (existsSync(folder) ? readdirSync(folder) : [])
    .filter((file) => !file.startsWith('.') && file.endsWith('.yaml'))
    .sort()) {
    const id = slug.parse(file.slice(0, -5))
    const entry = { id, ...model.parse(parse(readFileSync(join(folder, file), 'utf8'))) }
    // Runs can quote the full versioned name. Only registered IDs become file identifiers.
    for (const key of new Set([id, entry.name])) {
      ensure(!models.has(key), '模型 ID 或名称重复 ' + key)
      models.set(key, entry)
    }
  }
  return models
}

export interface ModelEntry {
  id: string
  name: string
}

export function listRegisteredModels(repoRoot = defaultRoot): ModelEntry[] {
  const entries = modelRegistry(repositoryPaths(repoRoot).content)
  return [...new Set(entries.values())].map(({ id, name }) => ({ id, name }))
}

export function slugify(input: string) {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '')
}

export function registerModel(
  opts: { id?: string; name: string },
  repoRoot = defaultRoot,
): ModelEntry {
  const name = opts.name.trim()
  ensure(name.length > 0, '模型名称不能为空')
  const id = slug.parse((opts.id?.trim() || slugify(name)).toLowerCase())
  const existing = listRegisteredModels(repoRoot)
  const hit = existing.find((m) => m.id === id || m.name === name || m.id === name || m.name === id)
  if (hit) {
    ensure(hit.id === id && hit.name === name, `模型 ID 或名称冲突：${hit.id} (${hit.name})`)
    return hit
  }
  const file = join(repositoryPaths(repoRoot).content, 'models', id + '.yaml')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, stringify({ name }), { flag: 'wx' })
  return { id, name }
}

export function resolveModel(
  modelRef: string,
  opts: { register?: boolean; modelId?: string } = {},
  repoRoot = defaultRoot,
): ModelEntry {
  const value = modelRef.trim()
  ensure(value.length > 0, '请指定模型名称或 ID')
  const existing = listRegisteredModels(repoRoot)
  const hit = existing.find((m) => m.id === value || m.name === value)
  if (hit) return hit
  if (opts.register) return registerModel({ id: opts.modelId, name: value }, repoRoot)
  throw new Error(`未在 content/models/ 中找到模型 ${value}（可传 --register-model 自动注册）`)
}
