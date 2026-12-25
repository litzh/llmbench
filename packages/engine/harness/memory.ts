import type { MemoryDelta } from './types.ts'

const KEY_RE = /^[a-zA-Z0-9_.:/-]{1,64}$/
const encoder = new TextEncoder()

export function byteLength(value: unknown): number {
  return encoder.encode(JSON.stringify(value) ?? 'null').length
}

export function validateMemoryKey(key: unknown): string {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw new Error('记忆键名无效：仅支持 1~64 位字母、数字及 _ . : / -')
  }
  return key
}

export function normalizeJsonValue(value: unknown): unknown {
  let raw: string | undefined
  try {
    raw = JSON.stringify(value)
  } catch {
    throw new Error('记忆值必须可序列化为 JSON')
  }
  if (raw === undefined) return null
  return JSON.parse(raw)
}

export interface MemoryLimits {
  maxKeys: number
  maxBytes: number
}

export class MemoryStore {
  readonly limits: MemoryLimits
  readonly data: Map<string, unknown>
  private opCount: number

  constructor(limits: MemoryLimits, initial: Record<string, unknown> = {}, initialOperations = 0) {
    this.limits = limits
    this.opCount = initialOperations
    this.data = new Map()
    for (const [k, v] of Object.entries(initial)) {
      this.data.set(validateMemoryKey(k), normalizeJsonValue(v))
    }
    if (this.data.size > limits.maxKeys || this.measureMap(this.data) > limits.maxBytes) {
      throw new Error('初始记忆超出上限')
    }
  }

  get operations(): number {
    return this.opCount
  }

  get(key: string): { found: boolean; value: unknown } {
    const k = validateMemoryKey(key)
    if (!this.data.has(k)) return { found: false, value: null }
    return { found: true, value: structuredClone(this.data.get(k)) }
  }

  set(key: string, value: unknown, source: 'tool' | 'js' = 'tool'): MemoryDelta {
    const k = validateMemoryKey(key)
    const normalized = normalizeJsonValue(value)
    const existed = this.data.has(k)
    const before = existed ? structuredClone(this.data.get(k)) : undefined
    if (!existed && this.data.size >= this.limits.maxKeys) {
      throw new Error(`结构化记忆键数量已达上限（最多 ${this.limits.maxKeys} 条）`)
    }
    const next = new Map(this.data)
    next.set(k, normalized)
    const totalBytes = this.measureMap(next)
    if (totalBytes > this.limits.maxBytes) {
      throw new Error(`结构化记忆体积超出上限（${totalBytes} > ${this.limits.maxBytes} 字节）`)
    }
    this.data.set(k, normalized)
    this.opCount++
    return {
      op: 'set',
      key: k,
      ...(existed ? { before } : {}),
      after: structuredClone(normalized),
      source,
    }
  }

  delete(key: string, source: 'tool' | 'js' = 'tool'): MemoryDelta | null {
    const k = validateMemoryKey(key)
    if (!this.data.has(k)) return null
    const before = structuredClone(this.data.get(k))
    this.data.delete(k)
    this.opCount++
    return { op: 'delete', key: k, before, source }
  }

  keys(prefix = ''): string[] {
    if (typeof prefix !== 'string') throw new Error('记忆键前缀必须为字符串')
    return [...this.data.keys()].filter((key) => key.startsWith(prefix)).sort()
  }

  snapshot(): Record<string, unknown> {
    return Object.fromEntries(this.keys().map((key) => [key, structuredClone(this.data.get(key))]))
  }

  stats() {
    return {
      keys: this.data.size,
      maxKeys: this.limits.maxKeys,
      bytes: this.measureMap(this.data),
      maxBytes: this.limits.maxBytes,
    }
  }

  summary(maxPreviewChars = 120, prefix = '') {
    return this.keys(prefix).map((key) => {
      const val = this.data.get(key)
      const json = JSON.stringify(val) ?? 'null'
      const end = /[\ud800-\udbff]/.test(json.charAt(maxPreviewChars - 1))
        ? maxPreviewChars - 1
        : maxPreviewChars
      return {
        key,
        bytes: encoder.encode(json).length,
        preview: json.length > maxPreviewChars ? json.slice(0, end) + '…' : json,
      }
    })
  }

  private measureMap(map: Map<string, unknown>): number {
    return byteLength(Object.fromEntries(map))
  }
}
