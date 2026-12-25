import { ensure } from '@llmbench/common'
import { requestUrl, type ApiProtocol } from './config.ts'
export class NetworkError extends Error {
  constructor() {
    super('模型接口请求失败')
    this.name = 'NetworkError'
  }
}

export class RequestError extends Error {
  get kind() {
    if (this.code === 401 || this.code === 403) return 'authentication'
    if (this.code === 429) return 'rate_limit'
    if (this.code >= 500) return 'server'
    return 'http'
  }

  code: number
  delay: number
  constructor(code: number, delay = 0) {
    super('HTTP ' + code)
    this.code = code
    this.delay = delay
  }
}
export async function* sse(response: Response) {
  const reader = response.body!.getReader(),
    decode = new TextDecoder()
  let pending = '',
    n = 0
  try {
    while (true) {
      const next = await reader.read()
      n += next.value?.length ?? 0
      ensure(n < 32 * 1024 * 1024, '流过长')
      pending += decode.decode(next.value, { stream: !next.done })
      const lines = pending.split(/\r?\n/)
      pending = next.done ? '' : lines.pop()!
      for (const line of lines)
        if (line.startsWith('data:') && line.slice(5).trim()) yield line.slice(5).trim()
      if (next.done) return
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
export async function postProvider(
  url: string,
  api: ApiProtocol,
  model: string,
  stream: boolean,
  key: string,
  body: unknown,
  signal: AbortSignal,
  send: typeof fetch,
) {
  const target = requestUrl(url, api, model, stream)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (api === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01'
    headers['anthropic-dangerous-direct-browser-access'] = 'true'
    if (key) headers['x-api-key'] = key
  } else if (api === 'gemini') {
    if (key) headers['x-goog-api-key'] = key
  } else {
    if (key) headers['Authorization'] = 'Bearer ' + key
  }
  const res = await send(target, {
    method: 'POST',
    headers,
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw new RequestError(res.status, Math.min(60, Number(res.headers.get('Retry-After')) || 0))
  }
  return res
}
