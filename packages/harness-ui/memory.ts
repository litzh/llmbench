import { useState } from 'react'
import { summarizeRunRow, type HarnessRunRecord, type HarnessRunSummary } from '@llmbench/harness'
import { createBrowserSandbox } from '@llmbench/harness/browser'
import {
  fromLocalSetup,
  type AgentHost,
  type SessionStore,
  type SettingsRepository,
} from './agentHost.ts'
import { blankSetup, type SavedSetup } from './chatSetup.ts'
import { connection, defaults } from './connections.ts'
import type { SavedHarnessConfig } from './harnessPresets.ts'

function memorySettings(): SettingsRepository {
  let active: string | undefined
  let saved: SavedSetup | undefined
  let presets: SavedHarnessConfig[] = []
  return {
    current: () => active,
    remember(id) {
      active = id
    },
    defaults: () => (saved ? fromLocalSetup(structuredClone(saved)) : blankSetup()),
    async saveDefaults(setup) {
      saved = structuredClone({ ...setup, scenarioId: '', mode: 'live' })
    },
    restore: fromLocalSetup,
    readPresets: () => structuredClone(presets),
    async savePresets(entries) {
      presets = structuredClone(entries)
    },
  }
}

// One repository per mounting. Copy at the boundary just as IndexedDB would.
export function useMemoryHost(): AgentHost {
  const [settings] = useState(memorySettings)
  const [summaries, setSummaries] = useState<HarnessRunSummary[]>([])
  const [repository] = useState(() => {
    const runs = new Map<string, HarnessRunRecord>()
    const setups = new Map<string, SavedSetup>()
    return {
      error: false,
      async loadRun(id) {
        return structuredClone(runs.get(id))
      },
      async loadSetup(id) {
        return structuredClone(setups.get(id))
      },
      async saveRun(record, setup) {
        const snapshot = structuredClone({ record, setup })
        const summary = summarizeRunRow(snapshot.record)
        runs.set(record.id, snapshot.record)
        if (snapshot.setup) setups.set(record.id, snapshot.setup)
        else setups.delete(record.id)
        setSummaries((prev) =>
          [summary, ...prev.filter((s) => s.id !== summary.id)].sort(
            (a, b) => b.updated - a.updated,
          ),
        )
        return true
      },
      async saveSetup(id, setup) {
        setups.set(id, structuredClone(setup))
      },
      async deleteRun(id) {
        runs.delete(id)
        setups.delete(id)
        setSummaries((prev) => prev.filter((s) => s.id !== id))
        return true
      },
    } satisfies Omit<SessionStore, 'summaries'>
  })
  return {
    sessions: { ...repository, summaries },
    settings,
    connections: { connection, defaults, profiles: () => [] },
    runtime: { sandbox: createBrowserSandbox },
  }
}
