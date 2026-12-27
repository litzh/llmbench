// Launch a single preselected game module. Neither the answer key nor the
// puzzle catalog is mounted inside the worker's environment.
import { readFileSync } from 'node:fs'
import { json } from 'node:stream/consumers'
import { pathToFileURL } from 'node:url'

const runner = await import(pathToFileURL(process.argv[2]).href)
const wasm = readFileSync(new URL(import.meta.resolve('quickjs-wasi/quickjs.wasm')))
const job = await json(process.stdin)
const result =
  process.argv[3] === 'forge'
    ? await runner.runForgeJob(job, wasm)
    : await runner.execute(wasm, job)
process.stdout.write(JSON.stringify(result))
