import { defaultsForChat, restoreSetup, saveDefaults, type SavedSetup } from './chatSetup.ts'
import { fromLocalSetup, tabSelection, type AgentHost } from './agentHost.ts'
import { connection, defaults, profiles, profileStorage } from './connections.ts'
import { presetStorageKey, readPresets, writePresets } from './harnessPresets.ts'
import { createBrowserSandbox } from '@llmbench/harness/browser'
import { Dexie, type Table } from 'dexie'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { type HarnessRunRecord, summarizeRunRow, type HarnessRunSummary } from '@llmbench/harness'

export { summarizeRunRow, type HarnessRunSummary }

interface PayloadRow {
  id: string
  record: HarnessRunRecord
}

const BACKUP_TS_KEY = 'llmbench-harness-last-backup-v3'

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

  // Attach the repository before HarnessShell's initial effect restores the current conversation.
  useLayoutEffect(() => {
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

function onStorageChange(key: string, notify: () => void) {
  const sync = (event: StorageEvent) => {
    if (event.key === null || event.key === key) notify()
  }
  window.addEventListener('storage', sync)
  return () => window.removeEventListener('storage', sync)
}

const settings: AgentHost['settings'] = {
  ...tabSelection,
  defaults: defaultsForChat,
  async saveDefaults(setup) {
    saveDefaults(fromLocalSetup(setup))
  },
  restore: restoreSetup,
  readPresets,
  async savePresets(entries) {
    writePresets(entries)
  },
  onConnectionChange: (invalidate) => onStorageChange(profileStorage, invalidate),
  onPresetChange: (refresh) => onStorageChange(presetStorageKey, refresh),
}

export function useBrowserHost() {
  return {
    sessions: useHarnessStore(),
    runtime: { sandbox: createBrowserSandbox },
    connections: { connection, defaults, profiles },
    settings,
  } satisfies AgentHost
}
