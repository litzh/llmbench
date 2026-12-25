import type { HarnessRunRecord, HarnessScenario } from '../../../packages/engine/harness/types.ts'
import type {
  QuestionCatalog,
  QuestionSet,
  FrozenSubmission,
} from '../../../packages/engine/questions/types.ts'
import type {
  TestRun,
  TestPlan,
  ResultRow,
  Evaluation,
  ExportOptions,
  ImportReport,
} from '../../../packages/engine/experiments/types.ts'
import type { ChatSetup } from '../components/harness/ChatSettings'
import type { useManualDriver } from '../components/harness/ManualDriver'

export type { TestRun, TestPlan, ResultRow, Evaluation, ExportOptions, ImportReport }
export interface ExperimentDetail {
  snapshot?: import('../../../packages/engine/harness/types.ts').TaskInput
  record: HarnessRunRecord // single-case record for ChatThread/TraceViewer
  frozen: FrozenSubmission
  evaluations: Evaluation[] // oldest first
}
export interface Experiments {
  catalog?: QuestionCatalog
  runs: TestRun[] // newest first
  rows: ResultRow[] // newest first, see row.evaluation?.grade
  plans: TestPlan[]
  sets: QuestionSet[] // personal only
  busy: boolean
  active?: { runId: string; attemptId?: string; pausing: boolean }
  activityFor?: (id: string) => Pick<Experiments, 'pending' | 'active' | 'pause' | 'stop'>
  pending: ReturnType<typeof useManualDriver>['pending']
  error: string
  clearError(): void
  preview(id: string): Promise<HarnessScenario>
  setupFor(item: TestRun | TestPlan): ChatSetup
  preflight(ids: string[], setup: ChatSetup): string[]
  saveSet(ids: string[], title: string): Promise<void>
  savePlan(ids: string[], setup: ChatSetup, title: string): Promise<void>
  removeSet(id: string): Promise<void>
  removePlan(id: string): Promise<void>
  start(ids: string[], setup: ChatSetup, title?: string): Promise<string>
  resume(runId: string, setup: ChatSetup): Promise<string>
  retry(runId: string, ids: string[], setup: ChatSetup): Promise<string>
  pause(): void
  stop(): void
  loadDetail(attemptId: string): Promise<ExperimentDetail>
  regrade(attemptId: string): Promise<void>
  exportZip(attemptIds: string[], options: ExportOptions): Promise<void>
  exportCsv(attemptIds: string[]): void
  inspect(file: File): Promise<ImportReport>
  confirm(): Promise<void>
}
export interface BrowserExperimentLibrary extends Experiments {
  backup(): Promise<{ library: Uint8Array; results?: Uint8Array }>
  inspectBackup(
    library: Uint8Array,
    results?: Uint8Array,
  ): Promise<{ message: string; apply: () => Promise<void> }>
}
