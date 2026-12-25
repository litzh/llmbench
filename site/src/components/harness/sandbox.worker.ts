import { QuickJS } from 'quickjs-wasi'
import url from 'quickjs-wasi/quickjs.wasm?url'
import { executeQuickJS } from '../../../../packages/engine/harness/sandbox.ts'
import type { JsExecRequest } from '../../../../packages/engine/harness/types.ts'

async function loadWasm() {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`无法加载 QuickJS（HTTP ${response.status}）`)
  return response.arrayBuffer()
}

self.onmessage = async ({ data }: MessageEvent<JsExecRequest>) => {
  self.postMessage(await executeQuickJS(data, QuickJS, loadWasm))
}
