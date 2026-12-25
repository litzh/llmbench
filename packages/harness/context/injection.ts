import { byteLength, type MemoryStore } from '../memory.ts'
import type { HarnessConfig, TaskContent } from '../types.ts'

export function injectMemory(store: MemoryStore, context: HarnessConfig['context']) {
  switch (context.memoryInjection) {
    case 'manual':
      return undefined
    case 'index':
      return store.keys().map((key) => ({ key, bytes: byteLength(store.get(key).value) }))
    case 'full':
      return store.snapshot()
    case 'pinned':
      return Object.fromEntries(
        context.pinnedKeys.toSorted().flatMap((key) => {
          const entry = store.get(key)
          return entry.found ? [[key, entry.value]] : []
        }),
      )
  }
}

// Data supplied by the model must never become a system instruction.
export function injectedContent(memory: unknown, summary?: string): TaskContent[] {
  const parts: TaskContent[] = []
  if (memory !== undefined) parts.push({ type: 'json', value: { harnessMemory: memory } })
  if (summary !== undefined) parts.push({ type: 'json', value: { harnessSummary: summary } })
  return parts
}
