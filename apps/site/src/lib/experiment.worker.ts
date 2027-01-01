import { runExperiment } from '@llmbench/engine/runner'
import type { Experiment, Question, Dataset } from '@llmbench/engine/types'

const pause = new AbortController()
let ack: (() => void) | undefined
const stop = new AbortController()
self.onmessage = async ({ data }) => {
  if (data === 'saved') {
    ack?.()
    return
  }
  if (data === 'pause') {
    pause.abort()
    return
  }
  if (data === 'stop') {
    stop.abort()
    return
  }
  const { run, dataset, questions, base, key, assets } = data as {
    run: Experiment
    dataset: Dataset
    questions: Question[]
    base: string
    key: string
    assets: string
  }
  try {
    await runExperiment(run, dataset, questions, {
      base,
      key,
      signal: stop.signal,
      paused: () => pause.signal.aborted,
      pauseSignal: pause.signal,
      image: async (q) => {
        const res = await fetch(new URL(q.image!, assets), {
          credentials: 'omit',
          redirect: 'error',
        })
        if (!res.ok) throw new Error('题图下载失败')
        return new Uint8Array(await res.arrayBuffer())
      },
      // Do not advance to the next request until IndexedDB has committed this journal entry.
      save: (record) =>
        new Promise((resolve) => {
          ack = resolve
          self.postMessage({ record })
        }),
    })
    self.postMessage({ done: true })
  } catch {
    self.postMessage({
      error: '试验中断，请检查题库版本、服务地址或网络。已保存的结果可在“我的试验”中查看。',
    })
  }
}
