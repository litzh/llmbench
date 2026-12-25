import { canonical } from '@llmbench/common'
import type { HarnessCaseRun, ToolCallTrace, VfsFile } from '../types.ts'

export interface TraceStore {
  put(value: unknown): string
  recordFiles(trace: ToolCallTrace): void
}

// Short per-case lookup keys only. Equality always checks the full canonical value,
// so a collision can never substitute one attachment for another.
function keyFor(text: string) {
  let key = 0
  for (let i = 0; i < text.length; i++) key = (Math.imul(key, 31) + text.charCodeAt(i)) >>> 0
  return `a${text.length.toString(36)}-${key.toString(36)}`
}

export function createTraceStore(c: HarnessCaseRun, initial: Record<string, VfsFile>): TraceStore {
  const artifacts = (c.artifacts ??= {})

  function put(value: unknown) {
    const text = canonical(value)
    const base = keyFor(text)
    let ref = base
    let collision = 0
    while (Object.hasOwn(artifacts, ref)) {
      if (canonical(artifacts[ref]) === text) return ref
      ref = base + '-' + ++collision
    }
    artifacts[ref] = structuredClone(value)
    return ref
  }

  c.initialFiles ??= Object.fromEntries(
    Object.entries(initial).map(([path, file]) => [path, put(file)]),
  )

  function recordFiles(trace: ToolCallTrace) {
    for (const delta of trace.vfsDeltas ?? []) {
      if (trace.ok && !trace.skipped) {
        if (delta.before) delta.beforeRef = put(delta.before)
        if (delta.after) delta.afterRef = put(delta.after)
      }
      delete delta.before
      delete delta.after
    }
  }

  return { put, recordFiles }
}

export function fileVersion(c: HarnessCaseRun, ref: string | undefined): VfsFile | undefined {
  if (!ref || !c.artifacts || !Object.hasOwn(c.artifacts, ref)) return undefined
  const file = c.artifacts[ref]
  if (
    !file ||
    typeof file !== 'object' ||
    !('content' in file) ||
    typeof file.content !== 'string' ||
    !('readonly' in file) ||
    typeof file.readonly !== 'boolean'
  )
    return undefined
  return { content: file.content, readonly: file.readonly }
}

/** Replay committed edits in call order. Turn zero is the initial mount. */
export function replayFiles(c: HarnessCaseRun, turnIndex: number): Record<string, VfsFile> {
  if (!c.initialFiles || !c.artifacts) return structuredClone(c.vfs)
  const refs = new Map(Object.entries(c.initialFiles))
  for (const turn of c.turns) {
    if (turn.index > turnIndex) break
    for (const call of turn.toolCalls) {
      if (!call.ok || call.skipped) continue
      for (const delta of call.vfsDeltas ?? []) {
        const { path, op, beforeRef, afterRef } = delta
        if (refs.get(path) !== beforeRef || (!beforeRef && op !== 'write')) {
          throw new Error(`第 ${turn.index} 轮的文件版本不连续（${path}）`)
        }
        if (op === 'delete') refs.delete(path)
        else if (afterRef) refs.set(path, afterRef)
        else throw new Error(`第 ${turn.index} 轮缺少文件版本（${path}）`)
      }
    }
  }
  return Object.fromEntries(
    Array.from(refs, ([path, ref]) => {
      const file = fileVersion(c, ref)
      if (!file) throw new Error(`找不到文件内容（${path}）`)
      return [path, file]
    }),
  )
}
