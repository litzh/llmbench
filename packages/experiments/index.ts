import type { QuestionRuntime } from '@llmbench/questions'
import { gradeRecord } from './attempt.ts'
import { inspectResults } from './archive.ts'
import { preflightJob, prepareJob, prepareQueue } from './queue.ts'

export * from './types.ts'
export * from './artifacts.ts'
export * from './results.ts'
export * from './store.ts'
export {
  attemptDigest,
  interruptAttempt,
  createRun,
  executionIdentity,
  makeProfile,
  outcome,
  profileIdentity,
  submittedProgram,
  withoutProgram,
} from './attempt.ts'
export { exportResults, readResults, savedPlanSchema } from './archive.ts'
export type { QueueOptions } from './queue.ts'

// A retry restarts a whole question and can consume its full turn budget again.
export const DEFAULT_BATCH_RETRIES = 2
export const maxModelRequests = (questions: number, turns: number, retries: number) =>
  questions * turns * (1 + retries)

/** Bind task creation and grading to this host's trusted question types. */
export function createExperiments(runtime: QuestionRuntime) {
  return {
    preflightJob: preflightJob.bind(null, runtime),
    prepareJob: prepareJob.bind(null, runtime),
    prepareQueue: prepareQueue.bind(null, runtime),
    gradeRecord: gradeRecord.bind(null, runtime),
    inspectResults: inspectResults.bind(null, runtime),
  }
}
