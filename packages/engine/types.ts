import { z } from 'zod'
import { digest, sha, slug } from '@llmbench/common'
import { optionsSchema, usageSchema } from '@llmbench/model'
import type { Bank, Grade } from 'rotation/types'

// Keep the original Engine entry point for callers of the legacy dataset format.
export type { Bank, Grade, Key, Question } from 'rotation/types'

export const ENGINE = 'llmbench-ts/1'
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
  structures?: { id: string; hash: string }[]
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
  structureHashes: z.record(slug, digest).optional(),
  ids: z.array(slug).min(1),
  config: optionsSchema,
  endpointHash: digest,
  state: z.enum(['paused', 'running', 'stopped', 'completed']),
  predictions: z.array(predictionSchema),
  active: z.array(progress),
  elapsed: z.number().nonnegative(),
})
export type Experiment = z.infer<typeof experimentSchema>
// Append-only catalog growth should not invalidate answers to unchanged structures.
// Only this project has stable case IDs across bank revisions. All other banks
// continue to require their original, complete hash.
export function matchesDataset(r: Experiment, b: Dataset) {
  if (r.benchmark !== b.id) return false
  if (b.id !== 'mrbench-structures' || !r.structureHashes || !b.structures) return r.hash === b.hash
  const current = new Map(b.structures.map((s) => [s.id, s.hash]))
  return r.ids.every((id) => {
    const base = id.split('-')[0]
    const hash = current.get(base)
    return typeof hash === 'string' && hash === r.structureHashes?.[base]
  })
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
