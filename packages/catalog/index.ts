// The repository's trusted question types are identical in all three hosts.
// IDs seed the original candidate pools. Imported data never chooses executable code.
import { createQuestionRegistry, staticQuestionType } from '@llmbench/questions'
import { createBlackboxQuestionType } from '@llmbench/blackbox'
import { createExperiments } from '@llmbench/experiments'
import { builtins } from './puzzles.ts'

const blackbox = createBlackboxQuestionType(builtins)
export const blackboxRules = Object.entries(builtins).map(([value, puzzle]) => ({
  value,
  label: 'B' + puzzle.id + ' ' + puzzle.title,
}))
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
