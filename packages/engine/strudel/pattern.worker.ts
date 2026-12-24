import { expandStrudel, type PatternInput } from './pattern.ts'

self.onmessage = ({ data }: MessageEvent<PatternInput>) => {
  try {
    self.postMessage(expandStrudel(data))
  } catch (error) {
    self.postMessage({ error: (error as Error).message })
  }
}
