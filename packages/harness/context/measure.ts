import type { TaskContent } from '../types.ts'
import { byteLength } from '../memory.ts'

const encoder = new TextEncoder()
export function textBytes(text: string) {
  return encoder.encode(text).length
}

export function measureContent(content: TaskContent[]) {
  let bytes = 0,
    imageCount = 0,
    imageBytes = 0
  for (const part of content) {
    if (part.type === 'image') {
      imageCount++
      imageBytes +=
        (part.data.length * 3) / 4 -
        (part.data.endsWith('==') ? 2 : part.data.endsWith('=') ? 1 : 0)
    } else bytes += part.type === 'text' ? textBytes(part.text) : byteLength(part.value)
  }
  return { bytes, imageCount, imageBytes }
}
