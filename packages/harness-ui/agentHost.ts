import { createContext, useContext } from 'react'
import type { Options } from '@llmbench/model'
import type {
  HarnessRunRecord,
  HarnessRunSummary,
  JsSandboxExecutor,
  TaskContent,
} from '@llmbench/harness'
import { createBrowserSandbox } from '@llmbench/harness/browser'
import type { ChatSetup } from './ChatSettings.tsx'
import type { useManualDriver } from './ManualDriver.tsx'
import type { SavedSetup } from './chatSetup.ts'
import { connection, defaults, type Profile } from './connections.ts'
import type { SavedHarnessConfig } from './harnessPresets.ts'

export interface SessionStore {
  summaries: HarnessRunSummary[]
  error: boolean
  loadRun(id: string): Promise<HarnessRunRecord | undefined>
  loadSetup(id: string): Promise<SavedSetup | undefined>
  saveRun(record: HarnessRunRecord, setup?: SavedSetup): Promise<boolean>
  saveSetup(id: string, setup: SavedSetup): Promise<void>
  deleteRun(id: string): Promise<boolean>
}

export interface SettingsRepository {
  defaults(): ChatSetup
  saveDefaults(setup: SavedSetup): Promise<void>
  restore(setup: SavedSetup): ChatSetup
  current(): string | undefined
  remember(id?: string): void
  readPresets(): SavedHarnessConfig[]
  savePresets(entries: SavedHarnessConfig[]): Promise<void>
  onConnectionChange?(invalidate: () => void): () => void
  onPresetChange?(refresh: () => void): () => void
}

export interface ConnectionProvider {
  profiles(): Profile[]
  connection: typeof connection
  defaults: Options
}

export interface AgentRuntime {
  sandbox(): JsSandboxExecutor
}

export interface RemoteModel {
  id: string
  name: string
  base: string
  options: Options
  ready: boolean
  unsupported?: ChatSetup['unsupported']
}

// An API-backed host delegates execution and credential resolution to its server.
export interface RemoteAgent {
  merge(ids: string[], setup: SavedSetup): Promise<HarnessRunRecord>
  models: RemoteModel[]
  presets: SavedHarnessConfig[]
  savePresets(entries: SavedHarnessConfig[]): Promise<void>
  defaults(): ChatSetup
  saveDefaults(setup: SavedSetup): Promise<void>
  chat(
    setup: SavedSetup,
    content?: TaskContent[],
    run?: HarnessRunRecord,
  ): Promise<HarnessRunRecord>
  selfTest(setup: SavedSetup, signal: AbortSignal): Promise<HarnessRunRecord>
  activity(
    id: string,
  ): { pending: ReturnType<typeof useManualDriver>['pending']; text: string } | undefined
  stop(id: string): void
}

export interface AgentHost {
  sessions: SessionStore
  settings: SettingsRepository
  runtime: AgentRuntime
  connections: ConnectionProvider
  remote?: RemoteAgent
}

export const AgentContext = createContext<AgentHost | null>(null)

export function useAgentHost(): AgentHost {
  const host = useContext(AgentContext)
  if (!host) throw new Error('请通过 AgentContext 提供 Agent 宿主。')
  return host
}

export function fromLocalSetup(saved: SavedSetup): ChatSetup {
  return { ...saved, draft: { ...saved.draft, key: '' } }
}

// Tab selection is optional. The stored record itself always lives in the session repository.
const activeKey = 'llmbench-harness-current-v3'
export const tabSelection = {
  current() {
    try {
      return sessionStorage.getItem(activeKey) ?? undefined
    } catch {
      return undefined
    }
  },
  remember(id?: string) {
    try {
      if (id) sessionStorage.setItem(activeKey, id)
      else sessionStorage.removeItem(activeKey)
    } catch {
      /* Browsers can disable session storage. */
    }
  },
}

export function createLocalHost(sessions: SessionStore, remote: RemoteAgent): AgentHost {
  return {
    sessions,
    remote,
    runtime: { sandbox: createBrowserSandbox },
    connections: { connection, defaults, profiles: () => [] },
    settings: {
      ...tabSelection,
      defaults: () => remote.defaults(),
      saveDefaults: (setup) => remote.saveDefaults(setup),
      restore: fromLocalSetup,
      readPresets: () => remote.presets,
      savePresets: (entries) => remote.savePresets(entries),
    },
  }
}
