import type { SavedSetup } from './chatSetup'
import Dexie, { type Table } from 'dexie'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { HarnessRunRecord, HarnessTier } from '../../../packages/engine/harness/types.ts'

export interface HarnessRunSummary {
  id: string
  chat: boolean
  name: string
  created: number
  updated: number
  mode: HarnessRunRecord['mode']
  scenarioId: string
  scenarioTitle: string
  scenarioHash: string
  model: string
  api: string
  effort: string
  tier: HarnessTier | 'custom'
  maxToolCallsPerTurn: number
  harnessFingerprint: string
  state: HarnessRunRecord['state']
  score: number
  maxScore: number
  passedCases: number
  totalCases: number
  turns: number
  toolCalls: number
  mergedFrom?: string[]
}

interface PayloadRow {
  id: string
  record: HarnessRunRecord
}

const BACKUP_TS_KEY = 'llmbench-harness-last-backup-v3'

export function summarizeRunRow(r: HarnessRunRecord): HarnessRunSummary {
  const turns = r.cases.reduce((acc, c) => acc + c.usage.turns, 0)
  const toolCalls = r.cases.reduce((acc, c) => acc + c.usage.toolCalls, 0)
  return {
    id: r.id,
    chat: 'chat' in r && !!r.chat,
    name: r.name,
    created: r.created,
    updated: r.updated,
    mode: r.mode,
    scenarioId: r.scenarioId,
    scenarioTitle: r.scenarioTitle,
    scenarioHash: r.scenarioHash,
    model: r.model,
    api: r.api,
    effort: r.effort,
    tier: r.manifest.tier,
    maxToolCallsPerTurn: r.budgets.maxToolCallsPerTurn,
    harnessFingerprint: r.harnessFingerprint,
    state: r.state,
    score: r.score,
    maxScore: r.maxScore,
    passedCases: r.passedCases,
    totalCases: r.cases.length,
    turns,
    toolCalls,
    ...(r.mergedFrom?.length ? { mergedFrom: r.mergedFrom } : {}),
  }
}

function readBackupTs(): number {
  try {
    const raw = Number(localStorage.getItem(BACKUP_TS_KEY) || 0)
    return Number.isFinite(raw) ? raw : 0
  } catch {
    return 0
  }
}

export function useHarnessStore() {
  const dbRef = useRef<{
    db: Dexie
    runs: Table<HarnessRunSummary, string>
    payloads: Table<PayloadRow, string>
    setups: Table<{ id: string; setup: SavedSetup }, string>
  } | null>(null)
  const [summaries, setSummaries] = useState<HarnessRunSummary[]>([])
  const [error, setError] = useState(false)
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [lastBackupAt, setLastBackupAt] = useState<number>(readBackupTs)

  useEffect(() => {
    const db = new Dexie('llmbench-harness-v3')
    db.version(1).stores({
      runs: 'id,updated,created,scenarioId,harnessFingerprint',
      payloads: 'id',
      setups: 'id',
    })
    const runs = db.table<HarnessRunSummary, string>('runs')
    const payloads = db.table<PayloadRow, string>('payloads')
    dbRef.current = { db, runs, payloads, setups: db.table('setups') }
    runs
      .orderBy('updated')
      .reverse()
      .toArray()
      .then(setSummaries)
      .catch(() => setError(true))

    if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      navigator.storage
        .persisted()
        .then(async (already) => {
          if (already) {
            setPersisted(true)
            return
          }
          if (navigator.storage.persist) {
            const granted = await navigator.storage.persist().catch(() => false)
            setPersisted(granted)
          } else {
            setPersisted(false)
          }
        })
        .catch(() => setPersisted(null))
    }

    return () => {
      dbRef.current = null
      db.close()
    }
  }, [])

  const saveRun = useCallback(async (record: HarnessRunRecord, setup?: SavedSetup) => {
    const tables = dbRef.current
    if (!tables) return false
    try {
      const summary = summarizeRunRow(record)
      await tables.db.transaction('rw', tables.runs, tables.payloads, tables.setups, async () => {
        await tables.runs.put(summary)
        await tables.payloads.put({ id: record.id, record })
        if (setup) await tables.setups.put({ id: record.id, setup })
        else await tables.setups.delete(record.id)
      })
      setError(false)
      setSummaries((prev) =>
        [summary, ...prev.filter((x) => x.id !== summary.id)].sort((a, b) => b.updated - a.updated),
      )
      return true
    } catch {
      setError(true)
      return false
    }
  }, [])

  const loadRun = useCallback(async (id: string): Promise<HarnessRunRecord | undefined> => {
    const tables = dbRef.current
    if (!tables) return undefined
    try {
      const row = await tables.payloads.get(id)
      return row?.record
    } catch {
      setError(true)
      return undefined
    }
  }, [])

  const saveSetup = useCallback(async (id: string, setup: SavedSetup) => {
    const tables = dbRef.current
    if (!tables) throw new Error('运行记录库尚未打开。')
    await tables.setups.put({ id, setup })
  }, [])

  const loadSetup = useCallback(
    async (id: string) => (await dbRef.current?.setups.get(id))?.setup,
    [],
  )

  const loadAllRuns = useCallback(async (): Promise<HarnessRunRecord[]> => {
    const tables = dbRef.current
    if (!tables) throw new Error('运行记录库尚未打开。')
    const rows = await tables.payloads.toArray()
    return rows.map((r) => r.record).sort((a, b) => b.updated - a.updated)
  }, [])

  const deleteRun = useCallback(async (id: string) => {
    const tables = dbRef.current
    if (!tables) return false
    try {
      await tables.db.transaction('rw', tables.runs, tables.payloads, tables.setups, async () => {
        await tables.runs.delete(id)
        await tables.payloads.delete(id)
        await tables.setups.delete(id)
      })
      setError(false)
      setSummaries((prev) => prev.filter((x) => x.id !== id))
      return true
    } catch {
      setError(true)
      return false
    }
  }, [])

  const markBackedUp = useCallback(() => {
    const now = Date.now()
    setLastBackupAt(now)
    try {
      localStorage.setItem(BACKUP_TS_KEY, String(now))
    } catch {}
  }, [])

  const unsavedCount = summaries.filter((s) => s.updated > lastBackupAt).length

  return {
    summaries,
    error,
    persisted,
    lastBackupAt,
    unsavedCount,
    saveRun,
    loadRun,
    loadSetup,
    saveSetup,
    loadAllRuns,
    deleteRun,
    markBackedUp,
  }
}

export type HarnessStore = ReturnType<typeof useHarnessStore>
