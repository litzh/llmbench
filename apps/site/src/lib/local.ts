import Dexie, { liveQuery, type Table } from 'dexie'
import { useEffect, useRef, useState } from 'react'
import { canonical, ensure } from '@llmbench/common'
import { parseLocal } from './localRecords'
import type { Benchmark, ScoredRun } from './data'
import type { Experiment } from '@llmbench/engine/types'
import type { PokerResults } from '@llmbench/poker'
import type { ChallengeRecord } from './pokerChallenge'
import type { BoxRecord } from '@llmbench/blackbox/record'
export type { BoxRecord }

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
export type Local = (BoxRecord | Replay | Artifact | Live | PokerRecord | ChallengeRecord) & {
  updated?: number
}
export function boxPayload({ updated: _, ...record }: BoxRecord & { updated?: number }) {
  return record
}
export function complete(r: Replay, now: number) {
  return Math.min(
    r.ids.length,
    Math.floor((r.elapsed + (r.started ? Math.max(0, now - r.started) : 0)) / r.step),
  )
}
function revision(record: Local) {
  return Math.max(Date.now(), (record.updated ?? record.created) + 1)
}

export function useLocal(list: Benchmark[]) {
  const store = useRef<Table<Local, string> | null>(null)
  const [records, set] = useState<Local[]>([])
  const [invalid, quarantine] = useState<unknown[]>([])
  const [error, setError] = useState(false)
  const [now, time] = useState(0)
  useEffect(() => {
    const db = new Dexie('llmbench')
    db.version(1).stores({ records: 'id,created' })
    const table = db.table<Local, string>('records')
    store.current = table
    time(Date.now())
    // Read every key, including legacy entries without a valid created index.
    const subscription = liveQuery(async () => {
      const raw = await table.toArray()
      const parsed = await Promise.allSettled(raw.map(parseLocal))
      const valid: Local[] = []
      const rejected: unknown[] = []
      parsed.forEach((item, i) => {
        if (item.status === 'fulfilled') valid.push(item.value)
        else rejected.push(raw[i])
      })
      return { valid, rejected }
    }).subscribe({
      next({ valid, rejected }) {
        set(valid.sort((a, b) => b.created - a.created))
        quarantine(rejected)
        time(Date.now())
      },
      error: () => setError(true),
    })
    return () => {
      subscription.unsubscribe()
      store.current = null
      db.close()
    }
  }, [])
  const active = records.some(
    (r) => r.kind === 'replay' && r.started && complete(r, now) < r.ids.length,
  )
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => time(Date.now()), 250)
    return () => clearInterval(timer)
  }, [active])

  function write<T>(operation: (table: Table<Local, string>) => Promise<T>) {
    const table = store.current
    ensure(table, '浏览器本地存储不可用')
    return table.db.transaction('rw', table, () => operation(table))
  }
  const changed = '试验已在其他页面更新或删除，请重新打开后重试'
  const find = (id: string) => store.current?.get(id)
  const add = (record: Local) =>
    write(async (table) => {
      ensure(!(await table.get(record.id)), '此试验已经存在')
      await table.add(record)
    })
  const rename = (id: string, name: string) =>
    write(async (table) => {
      const latest = await table.get(id)
      ensure(latest, changed)
      await table.update(id, { name, updated: revision(latest) })
    })
  const remove = (record: Local) =>
    write(async (table) => {
      ensure(canonical(await table.get(record.id)) === canonical(record), changed)
      await table.delete(record.id)
    })
  const removeInvalid = (raw: unknown) =>
    write(async (table) => {
      ensure(
        raw && typeof raw === 'object' && 'id' in raw && typeof raw.id === 'string',
        '记录缺少编号',
      )
      ensure(
        invalid.includes(raw) && canonical(await table.get(raw.id)) === canonical(raw),
        changed,
      )
      await table.delete(raw.id)
    })
  // Only the progress writer can change the journal. A simultaneous rename is independent.
  function saveProgress<T extends Live | BoxRecord | Replay | ChallengeRecord>(
    next: T,
    previous?: T,
  ) {
    return write(async (table) => {
      const latest = await table.get(next.id)
      if (previous) {
        ensure(latest && latest.kind === previous.kind, changed)
        const data = (x: Local) =>
          x.kind === 'live'
            ? x.experiment
            : x.kind === 'blackbox'
              ? x.trials
              : x.kind === 'poker-challenge'
                ? { ...x, name: undefined, updated: undefined }
                : x
        ensure(canonical(data(latest)) === canonical(data(previous)), changed)
      } else ensure(!latest, changed)
      const saved = { ...next, name: latest?.name ?? next.name, updated: revision(latest ?? next) }
      await table.put(saved)
      return saved
    })
  }
  const restore = (incoming: Local[], preview: Local[]) =>
    write(async (table) => {
      const expected = new Map(preview.map((x) => [x.id, x]))
      for (const record of incoming) {
        const latest = await table.get(record.id)
        ensure(
          canonical(latest) === canonical(expected.get(record.id)),
          '预览后试验已变化，请重新选择备份',
        )
        await table.put(record)
      }
    })
  return {
    records,
    invalid,
    now,
    add,
    rename,
    remove,
    removeInvalid,
    saveProgress,
    restore,
    error,
    find,
    list,
  }
}
export type Library = ReturnType<typeof useLocal>
