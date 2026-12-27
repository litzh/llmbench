import { z } from 'zod'
import { digest, sha, slug } from '@llmbench/common'
import { optionsSchema, usageSchema } from '@llmbench/model'

export const ENGINE = 'llmbench-ts/1'
export interface Question {
  id: string
  type: string
  prompt: string
  image?: string
  imageHash?: string
  images?: { file: string; title: string; hash: string }[]
  title?: string
  difficulty?: string
  ability?: string
  variant?: string
  modality?: string
  pairId?: string
  tags?: string[]
  author?: {
    model: string
    date?: string
    tool?: string
    effort?: string
    selfTest?: {
      solved: boolean
      queries: number
      passed?: number
    }
  }
}
export interface Key {
  answer: string
  labels?: string[]
  points?: [number, number, number][]
}
export interface Bank {
  questions: Question[]
  keys: Record<string, Key>
}
export interface Suite {
  id: string
  title: string
  ids: string[]
  hash: string
}
export interface Dataset {
  id: string
  hash: string
  suites: Suite[]
}
export const eventSchema = z.strictObject({
  elapsed_seconds: z.number().nonnegative(),
  answer: z
    .string()
    .max(32768)
    .refine((v) => !!v.trim())
    .nullable(),
})
export type Event = z.infer<typeof eventSchema>
const progress = z.strictObject({
  id: slug,
  started: z.number().nonnegative(),
  checkpoints: z.array(eventSchema).max(8),
  // Resuming an interrupted request adds an attempt without consuming a checkpoint.
  attempts: z.array(usageSchema),
  requiresContext: z.boolean(),
})
export type Progress = z.infer<typeof progress>
export const predictionSchema = progress.extend({
  status: z.enum([
    'ok',
    'api_error',
    'timeout',
    'tool_call',
    'empty_response',
    'truncated',
    'invalid_response',
  ]),
  response: z.string().max(1000000),
  latency_seconds: z.number().nonnegative(),
  error: z.string().max(200).optional(),
})
export type Prediction = z.infer<typeof predictionSchema>
export const experimentSchema = z.strictObject({
  version: z.literal(ENGINE),
  id: z.string().uuid(),
  created: z.number().nonnegative(),
  benchmark: slug,
  hash: digest,
  suite: slug,
  suiteHash: digest,
  ids: z.array(slug).min(1),
  config: optionsSchema,
  endpointHash: digest,
  state: z.enum(['paused', 'running', 'stopped', 'completed']),
  predictions: z.array(predictionSchema),
  active: z.array(progress),
  elapsed: z.number().nonnegative(),
})
export type Experiment = z.infer<typeof experimentSchema>
export interface Grade {
  correct: boolean
  valid: boolean
  status: string
  predicted?: string[]
  iou?: number
  mirror_iou?: number
}
export interface Answer extends Grade {
  seconds: number
  response: string
  recovered?: boolean
  timed_out?: boolean
  checkpoints?: (Event & Partial<Grade>)[]
}
export interface ScoredRun {
  results: Record<string, Answer>
  checkpoint?: {
    budget_curve: { seconds: number; correct: number; accuracy: number }[]
    checkpoint_coverage: number
    first_answer_seconds: number | null
    timeouts: number
    recovered: number
    revision_count: number
    revision_gain: number | null
    final_accuracy: number
    budget_accuracy: number
  }
}
export async function bankHash(benchmark: string, dataset: string, bank: Bank) {
  return sha({ benchmark, dataset, bank })
}
