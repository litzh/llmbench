import { ensure } from '@llmbench/common'
import type { ApiProtocol } from '@llmbench/model'

const keyNames = {
  'openai-chat': ['OPENAI_API_KEY'],
  'openai-responses': ['OPENAI_API_KEY'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
} satisfies Record<ApiProtocol, string[]>

export function providerKey(api: ApiProtocol, base: string, env: NodeJS.ProcessEnv) {
  const names = keyNames[api]
  const key = names.map((name) => env[name]?.trim()).find(Boolean)
  ensure(
    key || ['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname),
    '请设置 ' + names.join(' 或 '),
  )
  return key ?? ''
}
