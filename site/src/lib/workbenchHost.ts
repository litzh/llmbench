import { createContext, useContext, type ReactNode } from 'react'
import type { Options } from '../../../packages/engine/types.ts'
import type { HarnessRunRecord, TaskContent } from '../../../packages/engine/harness/types.ts'
import type { SavedSetup } from './chatSetup'
import type { SavedHarnessConfig } from './harnessPresets'
import type { Experiments } from './experimentTypes'
import type { ChatSetup } from '../components/harness/ChatSettings'

export type LocalPage = 'matrix' | 'connections' | 'workshop' | 'admission' | 'system'
export type LocalView = { page: 'local'; section: LocalPage; selected?: string[] }
export interface RemoteModel {
  id: string
  name: string
  base: string
  options: Options
  ready: boolean
  unsupported?: ChatSetup['unsupported']
}
export function fromLocalSetup(saved: SavedSetup): ChatSetup {
  return { ...saved, draft: { ...saved.draft, key: '' } }
}
export interface WorkbenchHost {
  canLeave: () => boolean
  merge: (ids: string[], setup: SavedSetup) => Promise<HarnessRunRecord>
  models: RemoteModel[]
  presets: SavedHarnessConfig[]
  savePresets: (entries: SavedHarnessConfig[]) => Promise<void>
  defaults: () => ChatSetup
  saveDefaults: (setup: SavedSetup) => Promise<void>
  count: number
  chat: (
    setup: SavedSetup,
    content?: TaskContent[],
    run?: HarnessRunRecord,
  ) => Promise<HarnessRunRecord>
  selfTest: (setup: SavedSetup, signal: AbortSignal) => Promise<HarnessRunRecord>
  activity: (id: string) => { pending: Experiments['pending']; text: string } | undefined
  stop: (id: string) => void
  render: (view: LocalView, openRun: (id: string) => void) => ReactNode
}
export const WorkbenchContext = createContext<WorkbenchHost | null>(null)
export const useWorkbench = () => useContext(WorkbenchContext)
