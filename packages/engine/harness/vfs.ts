import type { VfsDelta, VfsFile } from './types.ts'

const encoder = new TextEncoder()

export interface VfsLimits {
  maxFiles: number
  maxBytes: number
}

export function normalizeVfsPath(input: unknown): string {
  if (typeof input !== 'string') throw new Error('文件路径必须为字符串')
  const trimmed = input.trim().replaceAll('\\', '/').replace(/^\.\//, '')
  if (
    !trimmed ||
    trimmed.trim() !== trimmed ||
    /^(?:\/|[a-z]:)/i.test(trimmed) ||
    trimmed.endsWith('/')
  ) {
    throw new Error(`非法路径 "${input}"：请使用相对路径，不能以 / 开头或结尾`)
  }
  if (/[\0-\x1f\x7f]/.test(trimmed)) {
    throw new Error('文件路径包含非法控制字符')
  }
  const parts = trimmed.split('/')
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw new Error(`非法路径 "${input}"：禁止空段或 .. 跳出工作区`)
    }
  }
  if (trimmed.length > 160) throw new Error('文件路径过长（最多 160 字符）')
  return parts.join('/')
}

function normalizePrefix(prefix: string) {
  if (typeof prefix !== 'string') throw new Error('文件路径前缀必须为字符串')
  return normalizeVfsPath(prefix.trim().replace(/[\\/]$/, ''))
}

export class VirtualFS {
  readonly limits: VfsLimits
  private readonly files: Map<string, VfsFile>
  private readonly readonlyPrefixes: string[]
  private opCount: number

  constructor(
    limits: VfsLimits,
    initial: Record<string, VfsFile> = {},
    initialOperations = 0,
    readonlyPrefixes: string[] = [],
  ) {
    this.limits = limits
    this.opCount = initialOperations
    this.readonlyPrefixes = readonlyPrefixes.map(normalizePrefix)
    this.files = new Map()
    for (const [path, file] of Object.entries(initial)) {
      const normalized = normalizeVfsPath(path)
      if (this.files.has(normalized)) throw new Error(`工作区路径重复：${normalized}`)
      this.files.set(normalized, {
        content: String(file.content),
        readonly: Boolean(file.readonly) || this.isProtected(normalized),
      })
    }
    if (this.files.size > limits.maxFiles || this.stats().bytes > limits.maxBytes) {
      throw new Error('初始工作区超出上限')
    }
  }

  private isProtected(path: string) {
    return this.readonlyPrefixes.some((prefix) => path === prefix || path.startsWith(prefix + '/'))
  }

  get operations(): number {
    return this.opCount
  }

  list(prefix?: string) {
    const raw = prefix?.trim().replaceAll('\\', '/')
    const norm = raw && raw !== './' && raw !== '.' ? normalizePrefix(raw) : ''
    return [...this.files.entries()]
      .filter(([path]) => !norm || path === norm || path.startsWith(norm + '/'))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, file]) => ({
        path,
        readonly: file.readonly,
        bytes: encoder.encode(file.content).length,
        lines: file.content ? file.content.split('\n').length : 0,
      }))
  }

  read(path: string, startLine?: number, endLine?: number) {
    const p = normalizeVfsPath(path)
    const file = this.files.get(p)
    if (!file) throw new Error(`文件不存在：${p}`)
    for (const line of [startLine, endLine]) {
      if (line !== undefined && (!Number.isInteger(line) || line < 1)) {
        throw new Error('行号必须为正整数')
      }
    }
    const lines = file.content.split('\n')
    const start = startLine ?? 1
    const end = Math.min(lines.length, endLine ?? lines.length)
    if (start > end && lines.length > 0) {
      throw new Error(`行号范围无效：${start}..${end}（共 ${lines.length} 行）`)
    }
    const content = lines.slice(start - 1, end).join('\n')
    return {
      path: p,
      readonly: file.readonly,
      totalLines: lines.length,
      startLine: start,
      endLine: end,
      content,
    }
  }

  write(path: string, content: string): VfsDelta {
    const p = normalizeVfsPath(path)
    if (typeof content !== 'string') throw new Error('文件内容必须为字符串')
    const existing = this.files.get(p)
    if (existing?.readonly || this.isProtected(p)) throw new Error(`只读文件不可修改：${p}`)
    if (!existing && this.files.size >= this.limits.maxFiles) {
      throw new Error(`文件数量已达上限（最多 ${this.limits.maxFiles} 个）`)
    }
    const beforeSize = existing ? encoder.encode(existing.content).length : undefined
    const afterSize = encoder.encode(content).length
    const totalBytes = this.measureTotal(p, content)
    if (totalBytes > this.limits.maxBytes) {
      throw new Error(`工作区总大小超出上限（${totalBytes} > ${this.limits.maxBytes} 字节）`)
    }
    this.files.set(p, { content, readonly: false })
    this.opCount++
    return { op: 'write', path: p, ...(beforeSize !== undefined ? { beforeSize } : {}), afterSize }
  }

  patch(path: string, oldText: string, newText: string): VfsDelta {
    const p = normalizeVfsPath(path)
    if (typeof oldText !== 'string' || !oldText) throw new Error('oldText 不能为空')
    if (typeof newText !== 'string') throw new Error('newText 必须为字符串')
    const existing = this.files.get(p)
    if (!existing) throw new Error(`文件不存在：${p}`)
    if (existing.readonly) throw new Error(`只读文件不可修改：${p}`)
    const first = existing.content.indexOf(oldText)
    if (first === -1) throw new Error(`未在 ${p} 中找到匹配的 oldText`)
    if (existing.content.indexOf(oldText, first + 1) !== -1) {
      throw new Error(`oldText 在 ${p} 中出现多次，请提供更长上下文以唯一匹配`)
    }
    const updated =
      existing.content.slice(0, first) + newText + existing.content.slice(first + oldText.length)
    const beforeSize = encoder.encode(existing.content).length
    const afterSize = encoder.encode(updated).length
    const totalBytes = this.measureTotal(p, updated)
    if (totalBytes > this.limits.maxBytes) {
      throw new Error(`工作区总大小超出上限（${totalBytes} > ${this.limits.maxBytes} 字节）`)
    }
    this.files.set(p, { content: updated, readonly: false })
    this.opCount++
    return { op: 'patch', path: p, beforeSize, afterSize }
  }

  delete(path: string): VfsDelta {
    const p = normalizeVfsPath(path)
    const existing = this.files.get(p)
    if (!existing) throw new Error(`文件不存在：${p}`)
    if (existing.readonly) throw new Error(`只读文件不可删除：${p}`)
    const beforeSize = encoder.encode(existing.content).length
    this.files.delete(p)
    this.opCount++
    return { op: 'delete', path: p, beforeSize, afterSize: 0 }
  }

  paths(): string[] {
    return [...this.files.keys()].sort()
  }

  snapshot(): Record<string, VfsFile> {
    return Object.fromEntries(this.paths().map((path) => [path, { ...this.files.get(path)! }]))
  }

  stats() {
    let bytes = 0
    for (const f of this.files.values()) bytes += encoder.encode(f.content).length
    return {
      files: this.files.size,
      maxFiles: this.limits.maxFiles,
      bytes,
      maxBytes: this.limits.maxBytes,
    }
  }

  private measureTotal(targetPath: string, nextContent: string): number {
    let total = encoder.encode(nextContent).length
    for (const [path, file] of this.files) {
      if (path !== targetPath) total += encoder.encode(file.content).length
    }
    return total
  }
}
