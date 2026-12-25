import type { Options } from '@llmbench/model'
import type {
  HarnessCaseRun,
  HarnessConfig,
  HarnessRunRecord,
  HarnessUsageTotals,
  Termination,
  TaskInput,
} from '@llmbench/harness'
import type { FrozenSubmission, QuestionGrade, QuestionSummary } from '../questions/types.ts'

export type Mode = HarnessRunRecord['mode']
export interface Profile {
  id: string
  engine: number
  mode: Mode
  model: string
  options?: Options
  endpointHash?: string
  config: HarnessConfig
  promptHash: string
  systemPrompt?: string
}
export interface TestPlan {
  id: string
  title: string
  questions: string[]
  profile: Profile
  created: number
}
export type QuestionRef = Pick<QuestionSummary, 'id' | 'title' | 'version' | 'contentHash'>
export interface TestRun {
  id: string
  title: string
  created: number
  updated: number
  questions: QuestionRef[]
  profile: Profile
  state: 'ready' | 'running' | 'paused' | 'completed' | 'aborted' | 'interrupted'
  imported?: boolean
}
export type AttemptStatus =
  'running' | 'submitted' | 'zero' | 'unavailable' | 'aborted' | 'interrupted'
export interface Attempt {
  id: string
  runId: string
  questionId: string
  profileId: string
  executionId: string
  retryOf?: string
  startedAt: number
  finishedAt?: number
  elapsedSeconds: number
  usage: HarnessUsageTotals
  status: AttemptStatus
  termination?: Termination
  answerSource?: HarnessCaseRun['answerSource']
  programHash?: string
  snapshotHash?: string
  error?: string
  digest: string
}
export interface Evaluation {
  id: string
  attemptId: string
  created: number
  graderVersion: string
  grade?: QuestionGrade
  error?: string
  source: 'local' | 'imported' | 'verified'
  programSkipped?: boolean
}
export interface ResultRow extends Attempt {
  evaluation?: Evaluation
  hasTrace: boolean
}
export interface AttemptRecord {
  snapshot?: TaskInput
  attempt: Attempt
  frozen: FrozenSubmission
  trace?: HarnessCaseRun
  evaluations: Evaluation[]
}
export interface ResultBundle {
  runs: TestRun[]
  records: AttemptRecord[]
}
export interface ExportOptions {
  traces?: boolean
  prompts?: boolean
  programs?: boolean
}
export interface ImportReport {
  count: number
  added: number
  duplicate: number
  conflict: number
  incompatible: number
  mismatch: number
  issues: string[]
}
