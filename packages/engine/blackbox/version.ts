import { ensure, sha } from '../types.ts'

// These two releases stored only a whole-bank digest. Pin the original six definitions
// so a new question can never be passed off as one from an old experiment.
export const fixedPaperHash = '0720e1f494ba33ddfc57cbf8c7eb5ff01487ab1e3bf1206ddf530f0728e83aff'
export const issuedPaperHash = '67b72e84ffe31a812b9efafe91c3593f194d97c42db4733d6ac443dc87c94678'
type Hashes = Record<string, string>
const original: Hashes = {
  '01': '4e469ad70739457c63ea040ba4bde7530eab44ea6539c3c7d217b281ea9b1b10',
  '02': '5c584a0eaf17cee424813aa22beeee27e8023de24e45449f8aa310db29a82276',
  '03': 'ba70cf1716073514fff35640020643d1cf5ea4f17862187210bb88e8a73f8ff2',
  '04': '704ab7cb26186789680dfe5d7676c8f9247210990d0a3f80bb3212817f953795',
  '05': 'f3a61de113c04efd7ff68fcaf21fedc5a03e7c6a431377d14455a433742319ef',
  '06': '84a6a230fd24853fe2c97d2def2538bb6d311662e4eb7362b0e6043572370cd9',
}

interface Version {
  ids: string[]
  hash: string
  puzzleHashes?: Hashes
}

export function compatible(record: Version, current: Hashes | undefined) {
  const { ids, hash, puzzleHashes } = record
  if (!current || !ids.length || new Set(ids).size !== ids.length) return false
  const legacy = hash === fixedPaperHash || hash === issuedPaperHash
  if (
    legacy
      ? puzzleHashes !== undefined
      : !puzzleHashes || Object.keys(puzzleHashes).length !== ids.length
  )
    return false
  const versions = puzzleHashes ?? original
  return ids.every((id) => Object.hasOwn(current, id) && current[id] === versions[id])
}

export async function selectionVersion(ids: string[], current: Hashes | undefined) {
  ensure(current && ids.every((id) => Object.hasOwn(current, id)), '请重新生成题库数据')
  const puzzleHashes = Object.fromEntries(ids.map((id) => [id, current[id]]))
  const hash = await sha({ benchmark: 'blackbox', version: 3, ids, puzzleHashes })
  return { ids, puzzleHashes, hash }
}
