import { ensure, sha } from '../types.ts'

// The record format and the puzzle release evolve independently.
export const schemaVersion = 1
export const puzzleSetVersion = '2026.12.21'

type Hashes = Record<string, string>

interface Version {
  schemaVersion: number
  puzzleSetVersion: string
  ids: string[]
  hash: string
  puzzleHashes: Hashes
}

export function readable(record: Version) {
  return record.schemaVersion === schemaVersion && !!record.puzzleSetVersion
}

export function compatible(record: Version, current: Hashes | undefined) {
  const { ids, puzzleHashes } = record
  return (
    readable(record) &&
    record.puzzleSetVersion === puzzleSetVersion &&
    !!current &&
    ids.length > 0 &&
    new Set(ids).size === ids.length &&
    Object.keys(puzzleHashes).length === ids.length &&
    ids.every((id) => Object.hasOwn(current, id) && current[id] === puzzleHashes[id])
  )
}

export async function selectionVersion(ids: string[], current: Hashes | undefined) {
  ensure(current && ids.every((id) => Object.hasOwn(current, id)), '请重新生成题库数据')
  const puzzleHashes = Object.fromEntries(ids.map((id) => [id, current[id]]))
  const hash = await sha({ benchmark: 'blackbox', schemaVersion, ids, puzzleHashes })
  return { schemaVersion, puzzleSetVersion, ids, puzzleHashes, hash } as const
}
