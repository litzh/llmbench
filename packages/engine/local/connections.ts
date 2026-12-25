import { z } from 'zod'
import { ProxyAgent } from 'undici'
import { listRegisteredModels } from '../../cli/publish.ts'
import { apiProtocolSchema, endpoint, ensure, optionsSchema, slug, type Options } from '../types.ts'
import {
  buildHarnessRequest,
  requestHarnessTurn,
  type ChatExchange,
  type HarnessTurn,
  type ToolDefinition,
} from '../chat.ts'
import type { HarnessRunHost } from '../harness/context.ts'
import { createNodeSandbox } from '../harness/node-sandbox.ts'
import { Stop } from '../harness/budget.ts'
import type { Workspace } from './workspace.ts'

const name = z.string().trim().min(1).max(120)
const providerSchema = z.strictObject({
  id: z.uuid().default(() => crypto.randomUUID()),
  name,
  base: z.string().trim().max(2048),
  api: apiProtocolSchema,
  credential: z.enum(['memory', 'env', 'none']).default('memory'),
  env: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .optional(),
  proxy: z.string().max(2048).optional(),
  timeout: z.int().min(1).max(3600).default(600),
  concurrency: z.int().min(1).max(32).default(2),
  rpm: z.int().min(0).max(6000).default(0),
})
export type Provider = z.infer<typeof providerSchema>
const modelSchema = z.strictObject({
  id: z.uuid().default(() => crypto.randomUUID()),
  provider: z.uuid(),
  name,
  canonical: slug.optional(),
  options: optionsSchema,
  images: z.boolean().default(true),
  tools: z.boolean().default(true),
})
export type Model = z.infer<typeof modelSchema>
export type ConnectionView = {
  providers: (Provider & { ready: boolean; paused?: string })[]
  models: Model[]
  allowed: string[]
  registry: { id: string; name: string }[]
}
export type ConnectedModel = {
  id: string
  name: string
  base: string
  options: Options
  unsupported: { images: boolean; tools: boolean }
  ready: boolean
  canonical?: string
}
export interface RequestStats {
  code?: number
  disconnected?: boolean
  retryAfter?: number
  onSend: () => void
}

type Limit = { id: string; concurrency: number; rpm: number }
type Slot = { count: number; sent: number[] }
type Waiting = {
  limits: Limit[]
  signal: AbortSignal
  resolve: (done: () => void) => void
  reject: (error: unknown) => void
  abort: () => void
}

/** One shared rolling window for chats, probes and all experiments. */
export class RequestGate {
  private slots = new Map<string, Slot>()
  private waiting = new Set<Waiting>()
  private timer?: ReturnType<typeof setTimeout>
  private stopped = false
  private period: number
  constructor(period = 60_000) {
    this.period = period
  }
  async acquire(limits: Limit[], signal: AbortSignal) {
    signal.throwIfAborted()
    ensure(!this.stopped, '调度器已停止')
    return new Promise<() => void>((resolve, reject) => {
      const entry: Waiting = {
        limits,
        signal,
        resolve,
        reject,
        abort: () => {
          this.waiting.delete(entry)
          reject(new Stop('aborted', '调度已中止'))
          this.drain()
        },
      }
      signal.addEventListener('abort', entry.abort, { once: true })
      this.waiting.add(entry)
      this.drain()
    })
  }
  private drain() {
    clearTimeout(this.timer)
    let wait = Infinity
    const now = Date.now()
    for (const entry of this.waiting) {
      const slots = entry.limits.map(({ id }) => {
        const slot = this.slots.get(id) ?? { count: 0, sent: [] }
        this.slots.set(id, slot)
        while (slot.sent.length && now - slot.sent[0] >= this.period) slot.sent.shift()
        return slot
      })
      if (entry.limits.some(({ concurrency }, i) => slots[i].count >= concurrency)) continue
      const delay = Math.max(
        0,
        ...entry.limits.map(({ rpm }, i) => {
          const list = slots[i].sent
          return rpm && list.length >= rpm ? list[list.length - rpm] + this.period - now : 0
        }),
      )
      if (delay > 0) {
        wait = Math.min(wait, delay)
        continue
      }
      this.waiting.delete(entry)
      entry.signal.removeEventListener('abort', entry.abort)
      slots.forEach((slot, i) => {
        slot.count++
        if (entry.limits[i].rpm) slot.sent.push(now)
      })
      let done = false
      entry.resolve(() => {
        if (done) return
        done = true
        slots.forEach((slot) => slot.count--)
        this.drain()
      })
    }
    if (Number.isFinite(wait)) this.timer = setTimeout(() => this.drain(), wait)
  }
  close() {
    this.stopped = true
    clearTimeout(this.timer)
    for (const entry of this.waiting) {
      entry.signal.removeEventListener('abort', entry.abort)
      entry.reject(new Stop('aborted', '调度器已停止'))
    }
    this.waiting.clear()
  }
}

const allowedKeys = () =>
  (process.env.LLMBENCH_KEY_ENV ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
const local = (base: string) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname)
function sameTarget(a: Provider, b: Provider) {
  return (
    a.base === b.base &&
    a.proxy === b.proxy &&
    a.api === b.api &&
    a.credential === b.credential &&
    a.env === b.env
  )
}
export class Connections {
  readonly db: Workspace
  readonly gate = new RequestGate()
  private secrets = new Map<string, string>()
  private proxies = new Map<string, ProxyAgent>()
  private lifecycle = new AbortController()
  private transport: typeof fetch
  private limit: () => Limit
  constructor(db: Workspace, limit: () => Limit, transport: typeof fetch) {
    this.db = db
    this.limit = limit
    this.transport = transport
    for (const provider of this.providers()) this.secret(provider)
  }
  private secret(p: Provider) {
    if (p.credential === 'none') return local(p.base) ? '' : undefined
    if (p.credential === 'memory') return this.secrets.get(p.id)
    if (!p.env || !allowedKeys().includes(p.env)) return
    const value = process.env[p.env]?.trim()
    if (value) this.db.protect(value)
    return value || undefined
  }
  private providers() {
    return this.db.list<Provider>('providers')
  }
  private entries() {
    return this.db.list<Model>('models')
  }
  paused(id: string) {
    return this.db.get<string>('providerPause', id)
  }
  blocked(p: Provider) {
    return (
      this.paused(p.id) ??
      (this.secret(p) === undefined ? '缺少密钥，请在模型连接中设置' : undefined)
    )
  }
  pause(id: string, reason: string) {
    this.db.put('providerPause', id, reason)
  }
  private provider(id: string) {
    const provider = this.db.get<Provider>('providers', id)
    ensure(provider, '模型连接不存在，请重新选择')
    return provider
  }
  pair(modelId: string) {
    const model = this.db.get<Model>('models', modelId)
    ensure(model, '模型不存在，请重新选择')
    const provider = this.provider(model.provider)
    const options = { ...model.options, api: provider.api, timeout: provider.timeout }
    return { provider, model, options }
  }
  view(): ConnectionView {
    return {
      providers: this.providers().map((p) => ({
        ...p,
        ready: this.secret(p) !== undefined,
        paused: this.paused(p.id),
      })),
      models: this.entries(),
      allowed: allowedKeys(),
      registry: listRegisteredModels(this.db.repo),
    }
  }
  models(): ConnectedModel[] {
    return this.entries().map((m) => {
      const { provider: p, options } = this.pair(m.id)
      return {
        id: m.id,
        name: p.name + ' · ' + m.name,
        base: p.base,
        options,
        canonical: m.canonical,
        ready: !this.blocked(p),
        unsupported: { tools: !m.tools, images: !m.images },
      }
    })
  }
  saveProvider(payload: unknown) {
    const { provider: p, key } = z
      .strictObject({
        provider: providerSchema,
        key: z.string().trim().min(1).max(8192).optional(),
      })
      .parse(payload)
    if (key) this.db.protect(key)
    const old = this.db.get<Provider>('providers', p.id)
    endpoint(p.base, p.api)
    if (p.proxy) {
      const u = new URL(p.proxy)
      ensure(
        ['http:', 'https:'].includes(u.protocol) &&
          !u.username &&
          !u.password &&
          !u.search &&
          !u.hash &&
          u.pathname === '/',
        '代理地址不能含凭据、路径、查询参数或片段',
      )
    }
    ensure(p.credential === 'memory' || !key, '当前连接不接受临时密钥')
    if (p.credential === 'none') ensure(local(p.base), '仅本机模型可免密钥')
    if (p.credential === 'env') {
      ensure(
        p.env && allowedKeys().includes(p.env),
        '请用 LLMBENCH_KEY_ENV 明确授权该变量并重启服务',
      )
      if (old && !sameTarget(old, p) && old.env === p.env)
        throw Error('更换地址、代理或协议时请创建新连接并重新选择授权变量')
      this.secret(p)
    } else delete p.env
    this.db.assertPublic(p)
    this.db.put('providers', p.id, p)
    if (old && !sameTarget(old, p)) this.secrets.delete(p.id)
    if (key) this.secrets.set(p.id, key)
    this.db.remove('providerPause', p.id)
    return p.id
  }
  saveModel(payload: unknown) {
    const m = modelSchema.parse(payload)
    const p = this.provider(m.provider)
    ensure(m.id !== m.provider, '模型和服务商不能共用编号')
    m.options.api = p.api
    m.options.timeout = p.timeout
    endpoint(p.base, p.api, m.options.model)
    if (m.canonical)
      ensure(
        listRegisteredModels(this.db.repo).some((c) => c.id === m.canonical),
        '正式模型 ID 不存在',
      )
    this.db.assertPublic(m)
    this.db.put('models', m.id, m)
    return m.id
  }
  remove(id: string, kind: 'provider' | 'model') {
    if (kind === 'provider') {
      ensure(!this.entries().some((m) => m.provider === id), '请先移除该连接的模型')
      this.secrets.delete(id)
      this.db.remove('providers', id)
      this.db.remove('providerPause', id)
    } else this.db.remove('models', id)
  }
  host(modelId: string, signal: AbortSignal, stats?: RequestStats): HarnessRunHost {
    const { model, provider: p, options } = this.pair(modelId)
    const apiKey = this.secret(p)
    ensure(apiKey !== undefined, p.name + ' 缺少密钥，请在模型连接中设置')
    ensure(!this.paused(p.id), p.name + ' 已暂停，请在模型连接中检查并重新启用')
    const send: typeof fetch = async (url, init) => {
      const current = this.provider(p.id)
      ensure(
        sameTarget(p, current) && this.secret(current) === apiKey && !this.paused(p.id),
        '模型连接已变化或被暂停',
      )
      let dispatcher
      if (p.proxy) {
        dispatcher = this.proxies.get(p.proxy) ?? new ProxyAgent(p.proxy)
        this.proxies.set(p.proxy, dispatcher)
      }
      stats?.onSend()
      try {
        const response = await this.transport(
          url,
          dispatcher ? ({ ...init, dispatcher } as RequestInit) : init,
        )
        if (stats) {
          stats.code = response.status
          const seconds = response.headers.get('retry-after')
          if (seconds)
            stats.retryAfter = Math.min(
              3600,
              Math.max(0, Number(seconds) || (Date.parse(seconds) - Date.now()) / 1000 || 0),
            )
        }
        if ([401, 403, 400, 404].includes(response.status) && stats)
          this.pause(p.id, 'HTTP ' + response.status + '，请核对凭据、协议和模型参数')
        return response
      } catch (e) {
        if (stats && !init?.signal?.aborted) stats.disconnected = true
        throw e
      }
    }
    return {
      mode: 'live',
      baseUrl: p.base,
      options,
      apiKey,
      signal,
      supportsImages: model.images,
      supportsTools: model.tools,
      sandbox: createNodeSandbox(),
      send,
      acquireRequest: (signal) =>
        this.gate.acquire(
          [this.limit(), p, { id: model.id, concurrency: options.concurrency, rpm: options.rpm }],
          signal,
        ),
    }
  }
  async probe(payload: unknown) {
    const { id, kind } = z
      .strictObject({
        id: z.uuid(),
        kind: z.enum(['text', 'stream', 'tool', 'feedback', 'history', 'image', 'thinking']),
      })
      .parse(payload)
    const host = this.host(id, this.lifecycle.signal)
    const options = { ...host.options, stream: kind === 'stream' }
    const started = Date.now()
    const tool = kind === 'tool' || kind === 'feedback'
    const tools: ToolDefinition[] = tool
      ? [
          {
            name: 'probe',
            description: 'Return the verification code.',
            parameters: { type: 'object', properties: {}, additionalProperties: false },
          },
        ]
      : []
    const prompt =
      kind === 'history'
        ? 'Repeat the code from my previous message.'
        : tool
          ? 'Call probe once. Then print only the verification code it returned.'
          : kind === 'thinking'
            ? 'Show your thinking if supported and compute 144 * 7.'
            : 'Reply with only OK.'
    const history: ChatExchange[] =
      kind === 'history'
        ? [
            {
              content: [{ type: 'text', text: 'Remember the code Indigo42.' }],
              turns: [],
              response: 'OK',
            },
          ]
        : []
    const content =
      kind === 'image'
        ? [
            {
              type: 'image' as const,
              mimeType: 'image/png',
              data: 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAXklEQVR4nO3PMQ0AMAzAsPInvYLYYVWKESTzjhsd8KsBrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BbQHKU9LC7/CP1AAAAABJRU5ErkJggg==',
            },
            { type: 'text' as const, text: 'What color is this image? Answer in English.' },
          ]
        : prompt
    let streamed = false
    let count = 0
    async function ask(turns: HarnessTurn[]) {
      const release = await host.acquireRequest!(host.signal)
      try {
        const request = buildHarnessRequest(
          options,
          undefined,
          content,
          undefined,
          turns,
          tools,
          tool,
          history,
        )
        count++
        return await requestHarnessTurn(
          endpoint(host.baseUrl!, options.api, options.model),
          host.apiKey!,
          request,
          tools.map((t) => t.name),
          1,
          AbortSignal.any([host.signal, AbortSignal.timeout(options.timeout * 1000)]),
          { input: null, output: null },
          () => {},
          host.send,
          () => {
            streamed = true
          },
        )
      } finally {
        release()
      }
    }
    let reply = await ask([])
    if (kind === 'feedback' && reply.status === 'tool_calls') {
      const turn: HarnessTurn = {
        raw: reply.raw,
        reasoning: reply.reasoning,
        content: reply.content,
        calls: reply.calls.map((call) => ({ call, result: { code: 'Birch17' } })),
      }
      reply = await ask([turn])
    }
    const pass =
      kind === 'tool'
        ? reply.status === 'tool_calls'
        : reply.status === 'ok' &&
          (kind === 'stream'
            ? streamed
            : kind === 'thinking'
              ? !!reply.reasoning
              : kind === 'feedback'
                ? reply.response.includes('Birch17')
                : kind === 'history'
                  ? reply.response.includes('Indigo42')
                  : kind === 'image'
                    ? /white/i.test(reply.response)
                    : true)
    return { pass, count, ms: Date.now() - started, status: reply.status }
  }
  async close() {
    this.lifecycle.abort()
    this.gate.close()
    this.secrets.clear()
    await Promise.all([...this.proxies.values()].map((p) => p.destroy()))
  }
}
