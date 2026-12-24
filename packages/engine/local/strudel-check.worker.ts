import { parentPort, workerData } from 'node:worker_threads'
import { checkStrudelSyntax } from '../strudel/pattern.ts'

const { code, durationSec, cps } = workerData
try {
  parentPort!.postMessage(checkStrudelSyntax(code, durationSec, cps))
} catch (error) {
  parentPort!.postMessage({ error: (error as Error).message })
}
