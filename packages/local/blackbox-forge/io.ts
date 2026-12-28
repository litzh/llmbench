import { createHash } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { SelftestConflict } from '@llmbench/blackbox/selftest'
import { Problem } from '@llmbench/engine/project'

export const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

export function saveJson(path: string, data: unknown) {
  writeFileSync(path + '.tmp', JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

export function loadJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

export function parseJsonObject(data: Buffer): Record<string, unknown> {
  try {
    const v = JSON.parse(data.toString())
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
  } catch {}
  throw new Problem('需要 JSON 对象')
}

export function reportForgeError(error: unknown, status = 422): never {
  if (error instanceof Problem || (error instanceof Error && error.name === 'AbortError'))
    throw error
  throw new Problem((error as Error).message, error instanceof SelftestConflict ? 409 : status)
}
