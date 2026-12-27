import { modelConfigSchema } from 'modelkit'
import { z } from 'zod'

const fields = modelConfigSchema.shape

// Preserve the v0.5 field order and defaults when reading and writing existing
// profiles. Scheduling, pricing and checkpoint policy are outside ModelConfig.
export const optionsSchema = z
  .strictObject({
    api: fields.api,
    model: fields.model,
    protocol: z.enum(['strict', 'checkpoint']).default('strict'),
    timeout: fields.timeout,
    concurrency: z.number().int().min(1).max(16).default(1),
    retries: z.number().int().min(0).max(5).default(0),
    rpm: z.number().int().min(0).max(6000).default(0),
    effort: fields.effort,
    thinking: fields.thinking,
    stream: fields.stream,
    streamUsage: fields.streamUsage,
    maxTokens: fields.maxTokens,
    tokenField: fields.tokenField,
    temperature: fields.temperature,
    inputPrice: z.number().nonnegative().optional(),
    outputPrice: z.number().nonnegative().optional(),
  })
  .refine((o) => !(o.thinking === 'disabled' && o.effort), '关闭思考时请使用默认档位')
export type Options = z.infer<typeof optionsSchema>
