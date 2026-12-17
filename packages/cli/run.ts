import { z } from 'zod'
import { digest, ensure } from '../engine/types.ts'

// A blank YAML value is null. Keep explicit zeroes, including zero interventions.
const count = z
  .int()
  .nonnegative()
  .nullish()
  .transform((v) => v ?? undefined)
const amount = z
  .number()
  .nonnegative()
  .nullish()
  .transform((v) => v ?? undefined)
const recordedUsage = z
  .strictObject({
    elapsed_seconds: amount,
    input_tokens: count,
    cached_input_tokens: count,
    output_tokens: count,
    total_tokens: count,
    cost_usd: amount,
    note: z.string().trim().min(1).optional(),
  })
  .refine(
    ({ input_tokens, cached_input_tokens, output_tokens, total_tokens }) =>
      input_tokens == null ||
      cached_input_tokens == null ||
      output_tokens == null ||
      total_tokens == null ||
      total_tokens === input_tokens + cached_input_tokens + output_tokens,
    { path: ['total_tokens'], message: '总量应等于未命中输入、缓存命中和输出之和' },
  )
const execution = z.strictObject({
  turns: count,
  human_interventions: count,
})
export type RecordedUsage = z.infer<typeof recordedUsage>
export type Execution = z.infer<typeof execution>

const name = z.string().trim().min(1)
const run = z.strictObject({
  model: name,
  date: z.iso.date(),
  example: z.boolean().default(false),
  reference: z.boolean().optional(),
  tool: name.optional(),
  effort: name.optional(),
  dataset_hash: digest.optional(),
  usage: recordedUsage.optional(),
  execution: execution.optional(),
})
export function parseRun(input: unknown, manual: boolean) {
  const info = run.parse(input)
  ensure(
    manual || !(info.reference || info.tool || info.effort || info.usage || info.execution),
    '推理评测的运行配置和用量由实验文件提供',
  )
  return info
}
