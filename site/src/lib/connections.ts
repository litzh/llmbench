import { endpoint, optionsSchema, validateGeminiModel, type Options } from '@llmbench/model'
import { ensure } from '@llmbench/common'

export const profileStorage = 'llmbench-connections-v1'

// Old profiles contained the entire experiment config. Only these model parameters travel between tests.
export function modelOptions(o: Options) {
  return {
    api: o.api,
    model: o.model,
    effort: o.effort,
    thinking: o.thinking,
    temperature: o.temperature,
    maxTokens: o.maxTokens,
    tokenField: o.tokenField,
    stream: o.stream,
    streamUsage: o.streamUsage,
  }
}

export const defaults: Options = { ...optionsSchema.parse({ model: 'new' }), model: '' }

export interface Profile {
  name: string
  base: string
  options: ReturnType<typeof modelOptions>
  apiKey?: string
}

export function profiles(): Profile[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(profileStorage) ?? '[]')
    if (!Array.isArray(data)) return []
    return data.flatMap((item) => {
      if (typeof item?.name !== 'string' || !item.name.trim() || typeof item.base !== 'string')
        return []
      const parsed = optionsSchema.safeParse(item.options)
      if (!parsed.success) return []
      return [
        {
          name: item.name,
          base: item.base,
          options: modelOptions(parsed.data),
          ...(typeof item.apiKey === 'string' && item.apiKey ? { apiKey: item.apiKey } : {}),
        },
      ]
    })
  } catch {
    return []
  }
}

export function writeProfiles(list: Profile[]) {
  try {
    localStorage.setItem(profileStorage, JSON.stringify(list))
  } catch {
    throw new Error('无法写入浏览器存储，请检查站点权限或可用空间。')
  }
}

export function connection(
  base: string,
  key: string,
  options: Options,
  labels: string[],
  requireKey = true,
) {
  let url: string
  try {
    url = endpoint(base, options.api)
  } catch {
    throw new Error(
      '请填写有效的 HTTPS 服务地址，本机可用 HTTP。地址不能包含凭据、查询参数或片段。',
    )
  }
  ensure(
    !requireKey || key || ['localhost', '[::1]', '127.0.0.1'].includes(new URL(url).hostname),
    '请填写 API Key',
  )
  ensure(!/\s/.test(key), '密钥不能包含空格或换行')
  ensure(
    !key || ![base, ...labels, options.model, options.effort].some((s) => s.includes(key)),
    '密钥只可填写在 API Key 栏',
  )
  ensure(options.model.trim(), '请填写模型 ID')
  ensure(options.thinking !== 'disabled' || !options.effort.trim(), '关闭思考时请清空思考档位')
  const parsed = optionsSchema.safeParse(options)
  ensure(parsed.success, '请检查模型 ID、思考档位和数值参数')
  if (parsed.data.api === 'gemini') validateGeminiModel(new URL(url).pathname, parsed.data.model)
  return { base: base.trim(), url, key, options: parsed.data }
}
