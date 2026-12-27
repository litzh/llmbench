import { optionsSchema, type Options, type ModelConfig } from '@llmbench/model'
import { connection as validateModel } from 'web-harness/ui/connections'
export * from 'web-harness/ui/connections'

// 评测调度、计价等配置仅属于 LLMBench，不能在校验模型连接后丢失。
export const defaults: Options = { ...optionsSchema.parse({ model: 'new' }), model: '' }
export function connection(
  base: string,
  key: string,
  options: ModelConfig,
  labels: string[],
  requireKey = true,
) {
  const conn = validateModel(base, key, options, labels, requireKey)
  return { ...conn, options: optionsSchema.parse(options) }
}
