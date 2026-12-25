import { parentPort, workerData } from 'node:worker_threads'
import { checkStrudelSyntax } from '@llmbench/engine/strudel/pattern'

const { code, durationSec, cps } = workerData
try {
  parentPort!.postMessage(checkStrudelSyntax(code, durationSec, cps))
} catch (error) {
  parentPort!.postMessage({ error: (error as Error).message })
}
