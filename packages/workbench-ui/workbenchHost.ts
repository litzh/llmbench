import { createContext, useContext, type ReactNode } from 'react'

export type LocalPage = 'matrix' | 'connections' | 'workshop' | 'admission' | 'system'
export type LocalView = { page: 'local'; section: LocalPage; selected?: string[] }
export interface WorkbenchHost {
  canLeave: () => boolean
  count: number
  render: (view: LocalView, openRun: (id: string) => void) => ReactNode
}
export const WorkbenchContext = createContext<WorkbenchHost | null>(null)
export const useWorkbench = () => useContext(WorkbenchContext)
