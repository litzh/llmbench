import { z } from 'zod'
import { ensure, slug } from '@llmbench/common'
import { experimentSchema } from '@llmbench/engine/types'
import { parsePoker } from '@llmbench/poker'
import type { Local } from './local'

const timestamp = z.number().nonnegative().max(8.64e15)
const mazeCount = z.int().nonnegative()
const mazeScore = z.number().min(0).max(100)
const mazeStats = z.object({
  total: mazeCount,
  passed: mazeCount,
  passRate: z.number().min(0).max(1),
  average: mazeScore,
  optimal: mazeCount,
  dead: mazeCount,
  hidden: mazeCount,
  continued: mazeCount,
})
const base = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  benchmark: slug,
  hash: z.string().min(1),
  created: timestamp,
  updated: timestamp.optional(),
})
const answers = z.record(
  slug,
  z.looseObject({
    seconds: z.number().nonnegative(),
    valid: z.boolean(),
    correct: z.boolean(),
    status: z.string(),
    response: z.string().nullable(),
    predicted: z.array(z.string()).optional(),
    iou: z.number().optional(),
    maze: z
      .object({
        score: mazeScore,
        steps: mazeCount,
        message: z.string(),
        errorStep: mazeCount.optional(),
        deadStep: mazeCount.optional(),
        hidden: z.boolean(),
        after: mazeCount,
      })
      .optional(),
    recovered: z.boolean().optional(),
    checkpoints: z
      .array(
        z.looseObject({
          answer: z.string().nullable(),
          elapsed_seconds: z.number().nonnegative(),
          correct: z.boolean().optional(),
          valid: z.boolean().optional(),
        }),
      )
      .optional(),
  }),
)
const live = base.extend({
  kind: z.literal('live'),
  experiment: experimentSchema,
  scored: z.object({
    results: answers,
    maze: mazeStats
      .extend({
        byDifficulty: z.record(slug, mazeStats),
        byMechanic: z.record(slug, mazeStats),
      })
      .optional(),
    checkpoint: z
      .looseObject({
        budget_curve: z.array(
          z.object({ seconds: z.number(), correct: z.number(), accuracy: z.number() }),
        ),
        checkpoint_coverage: z.number(),
        first_answer_seconds: z.number().nullable(),
      })
      .optional(),
  }),
})
const replay = base.extend({
  kind: z.literal('replay'),
  source: z.string(),
  ids: z.array(slug).min(1),
  step: z.number().positive(),
  elapsed: z.number().nonnegative(),
  started: timestamp.nullable(),
  values: answers,
})
const html = base.extend({ kind: z.literal('html'), caseId: z.string().min(1), html: z.string() })

// This boundary is also used when opening an older IndexedDB. It must work offline
// and must never run a program from a historical BlackBox submission.
export async function parseLocal(raw: unknown): Promise<Local> {
  const value = z.looseObject({ kind: z.string() }).parse(raw)
  switch (value.kind) {
    case 'blackbox': {
      const { updated, ...record } = value
      const { parseRecord } = await import('blackbox/record')
      const parsed = await parseRecord(record)
      return updated === undefined ? parsed : { ...parsed, updated: timestamp.parse(updated) }
    }
    case 'poker-challenge': {
      const { challengeRecordSchema } = await import('./pokerChallenge')
      return challengeRecordSchema.parse(raw)
    }
    case 'poker':
      return { ...base.parse(value), kind: 'poker', results: parsePoker(value.results) }
    case 'html':
      return html.parse(value)
    case 'replay': {
      const r = replay.parse(value)
      ensure(
        r.ids.every((id) => Object.hasOwn(r.values, id)),
        '回放记录缺少答题数据',
      )
      return r
    }
    case 'live': {
      const r = live.parse(value)
      const x = r.experiment
      ensure(
        r.id === x.id &&
          r.created === x.created &&
          r.benchmark === x.benchmark &&
          r.hash === x.hash,
        '试验标识或题库信息不匹配',
      )
      const attempts = [...x.active, ...x.predictions]
      ensure(
        new Set(x.ids).size === x.ids.length &&
          new Set(attempts.map((p) => p.id)).size === attempts.length &&
          attempts.every((p) => x.ids.includes(p.id)) &&
          (x.state !== 'completed' || x.predictions.length === x.ids.length),
        '试验题号或状态不一致',
      )
      ensure(
        x.predictions.length === Object.keys(r.scored.results).length &&
          x.predictions.every((p) => Object.hasOwn(r.scored.results, p.id)),
        '试验成绩不完整',
      )
      return r
    }
    default:
      throw new Error('不支持的试验记录类型')
  }
}
