import { z } from 'zod'
import { digest, ensure } from '@llmbench/common'
import { modelConfigSchema, modelFingerprint } from '@llmbench/model'
import { PokerChallenge, findChallenge, scoreChallenge } from '@llmbench/poker/challenge'
import type { Benchmark } from './data'

const count = z.int().nonnegative()
const progress = z.strictObject({
  challenge: z.string().transform((id) => findChallenge(id).id),
  attempts: z.array(
    z.strictObject({
      kind: z.enum(['random', 'practice']),
      seed: z.string().regex(/^[A-Z1-9]{1,8}$/),
      status: z.enum(['playing', 'loss', 'win', 'abandoned', 'limit']),
      ante: z.int().min(1).max(8),
      round: count,
      actions: z.array(z.record(z.string(), z.unknown())).max(10000),
    }),
  ),
  note: z.string().max(2000),
  summary: z.string().max(2000),
})

export const challengeRecordSchema = z.strictObject({
  kind: z.literal('poker-challenge'),
  version: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1),
  benchmark: z.literal('poker-challenge'),
  hash: digest,
  created: count,
  updated: count.optional(),
  config: modelConfigSchema,
  endpointHash: digest,
  turns: count,
  input: count,
  output: count,
  progress,
})
export type ChallengeRecord = z.infer<typeof challengeRecordSchema>

export async function challengeKey(
  record: Pick<ChallengeRecord, 'endpointHash' | 'config' | 'progress' | 'hash'>,
) {
  const model = await modelFingerprint(record.endpointHash, record.config)
  return ['poker', record.hash, record.progress.challenge, model].join('-')
}

export async function verifyChallengeRecord(raw: unknown, list: Benchmark[]) {
  const record = challengeRecordSchema.parse(raw)
  const b = list.find((b) => b.scoring === 'poker-challenge' && b.id === record.benchmark)
  ensure(b && record.hash === b.hash, '挑战规则版本不一致')
  new PokerChallenge(record.progress.challenge, record.progress)
  return record
}

export function challengeRanks(records: ChallengeRecord[]) {
  const ranked = records
    .map((record) => ({ record, ...scoreChallenge(record.progress) }))
    .filter((r) => r.passed)
    .sort((a, b) => a.count - b.count || a.record.created - b.record.created)
  let rank = 0
  return ranked.map((row, i) => {
    if (!i || row.count !== ranked[i - 1].count) rank = i + 1
    return { ...row, rank }
  })
}
