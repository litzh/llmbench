// The repository's trusted question types are identical in all three hosts.
// IDs seed the original candidate pools. Imported data never chooses executable code.
import { createQuestionRegistry, staticQuestionType } from '@llmbench/questions'
import { createBlackboxQuestionType } from '@llmbench/blackbox'
import { createExperiments } from '@llmbench/experiments'
import holes from '../../content/benchmarks/blackbox/puzzles/001-holes.ts'
import histogram from '../../content/benchmarks/blackbox/puzzles/002-histogram.ts'

const blackbox = createBlackboxQuestionType({ holes: holes('01'), histogram: histogram('02') })
export const { previewPaper, validateBlackbox } = blackbox
export const registry = createQuestionRegistry([staticQuestionType, blackbox])
export const {
  questionSourceSchema,
  materializeQuestion,
  loadQuestion,
  createQuestionTask,
  evaluateQuestion,
  graderVersion,
} = registry
export type Question = Awaited<ReturnType<typeof loadQuestion>>
export type QuestionSource = ReturnType<typeof questionSourceSchema.parse>
export const { gradeRecord, prepareQueue, preflightJob, prepareJob, inspectResults } =
  createExperiments(registry)
