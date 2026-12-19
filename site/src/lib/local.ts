import Dexie, { type Table } from 'dexie'
import { useEffect, useRef, useState } from 'react'
import type { ScoredRun } from './data'
import type { Experiment } from '../../../packages/engine/types.ts'
import type { PokerResults } from '../../../packages/engine/poker.ts'

interface Base {
  id: string
  name: string
  benchmark: string
  hash: string
  created: number
}
export interface Replay extends Base {
  kind: 'replay'
  source: string
  ids: string[]
  step: number
  elapsed: number
  started: number | null
  // Save the actual answers so a later version of the catalog can't change a local record.
  values: ScoredRun['results']
}
export interface Artifact extends Base {
  kind: 'html'
  caseId: string
  html: string
}
export interface Live extends Base {
  kind: 'live'
  experiment: Experiment
  scored: ScoredRun
}
export interface PokerRecord extends Base {
  kind: 'poker'
  results: PokerResults
}
export interface BoxRecord extends Base {
  kind: 'blackbox'
  puzzleHashes?: Record<string, string>
  trials: import('../../../packages/engine/blackbox/protocol.ts').Trial[]
  model: string
  timeout: number
  effort: string
  ids: string[]
}
export type Local = BoxRecord | Replay | Artifact | Live | PokerRecord
export function complete(r: Replay, now: number) {
  return Math.min(
    r.ids.length,
    Math.floor((r.elapsed + (r.started ? Math.max(0, now - r.started) : 0)) / r.step),
  )
}
export function useLocal() {
  const store = useRef<Table<Local> | null>(null)
  const [records, set] = useState<Local[]>([])
  const [error, setError] = useState(false)
  const [now, time] = useState(0)
  useEffect(() => {
    const db = new Dexie('llmbench-v1')
    db.version(1).stores({ records: 'id,created' })
    const table = db.table('records') as Table<Local>
    store.current = table
    time(Date.now())
    table
      .orderBy('created')
      .reverse()
      .toArray()
      .then(set)
      .catch(() => setError(true))
    return () => {
      store.current = null
      db.close()
    }
  }, [])
  const active = records.some((r) => r.kind === 'replay' && r.started && complete(r, now) < r.ids.length)
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => time(Date.now()), 250)
    return () => clearInterval(timer)
  }, [active])
  async function update(r: Local, remove = false) {
    const table = store.current
    if (!table) return false
    try {
      if (remove) await table.delete(r.id)
      else await table.put(r)
    } catch {
      setError(true)
      return false
    }
    time(Date.now())
    set((prev) => {
      const list = prev.filter((x) => x.id !== r.id)
      return remove ? list : [r, ...list].sort((a, b) => b.created - a.created)
    })
    return true
  }
  const find = (id: string) => store.current?.get(id)
  return { records, now, update, error, find }
}
export type Library = ReturnType<typeof useLocal>
