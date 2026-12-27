import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { markdownToHast } from 'satteri'
import { z } from 'zod'
import { digest, ensure } from '@llmbench/common'
import { POKER_COUNT } from '@llmbench/engine/poker-suite'

// Public run directories can include model versions such as k3.1 or v4.1.
export const runId = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/, '实验 ID 应由小写字母或数字组成，可用中划线或点分隔')
  .refine((s) => !Object.hasOwn(Object.prototype, s))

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
export const recordedUsage = z
  .strictObject({
    model_seconds: amount,
    elapsed_seconds: amount,
    first_pass_seconds: amount,
    model_calls: count,
    tool_calls: count,
    max_context_tokens: count,
    max_input_tokens: count,
    max_output_tokens: count,
    development_games: z
      .int()
      .min(0)
      .max(POKER_COUNT)
      .nullish()
      .transform((v) => v ?? undefined),
    input_tokens: count,
    cached_input_tokens: count,
    cache_write_tokens: count,
    output_tokens: count,
    reasoning_tokens: count,
    total_tokens: count,
    cost_usd: amount,
    note: z.string().trim().min(1).optional(),
  })
  .refine(
    ({ first_pass_seconds, elapsed_seconds }) =>
      first_pass_seconds == null ||
      elapsed_seconds == null ||
      first_pass_seconds <= elapsed_seconds,
    { path: ['first_pass_seconds'], message: '首次通关耗时不能超过最终提交耗时' },
  )
  .refine(
    ({ reasoning_tokens, output_tokens }) =>
      reasoning_tokens == null || output_tokens == null || reasoning_tokens <= output_tokens,
    { path: ['reasoning_tokens'], message: '推理用量应包含在输出用量中' },
  )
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
  reference_frames_visible: z.boolean().optional(),
})
export type RecordedUsage = z.infer<typeof recordedUsage>
export type Execution = z.infer<typeof execution>

const name = z.string().trim().min(1)
// Validate without trimming indentation or trailing line breaks from the prompt.
const body = z.string().regex(/\S/, '附加提示词不能为空')
const prompt = z.union([
  body,
  z.strictObject({ title: name.optional(), text: body }),
  z.strictObject({
    title: name.optional(),
    file: z.string().regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*\.md$/u, '请引用同目录的 .md 文件'),
  }),
])
const judgeMeta = z.strictObject({
  model: name,
  tool: name.optional(),
  effort: name.optional(),
  date: z.iso.date(),
  blind: z.literal(true),
  rubric: name,
  evidence_sha256: digest,
  edited: z.boolean(),
  scores: z.record(name, z.int().min(0).max(100)),
  flags: z.array(name.max(120)).max(12),
})
export type JudgeMeta = z.infer<typeof judgeMeta>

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
  judge: judgeMeta.optional(),
  additional_prompts: z.array(prompt).optional(),
})
export function parseRun(input: unknown, manual: boolean) {
  const info = run.parse(input)
  ensure(manual || !info.additional_prompts, '只有外部作品可以记录附加提示词')
  ensure(
    manual || !(info.reference || info.tool || info.effort || info.usage || info.execution),
    '推理评测的运行配置和用量由实验文件提供',
  )
  return info
}

export function compilePrompts(folder: string, prompts: z.infer<typeof prompt>[]) {
  return prompts.map((item) => {
    const entry = typeof item === 'string' ? { text: item } : item
    const text = 'file' in entry ? readFileSync(join(folder, entry.file), 'utf8') : entry.text
    ensure(text.trim(), '附加提示词不能为空 ' + ('file' in entry ? entry.file : ''))
    return { title: entry.title, text, tree: markdownToHast(text, { position: false }) }
  })
}
export type AdditionalPrompt = ReturnType<typeof compilePrompts>[number]
