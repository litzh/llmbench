// Run in a disposable, permission-restricted Node process. Only JSON crosses
// the boundary. No host functions or object references enter the VM.
import { createInterface } from 'node:readline'
import { stripTypeScriptTypes } from 'node:module'
import { createContext, SourceTextModule, runInContext } from 'node:vm'

const realm = createContext(Object.create(null), {
  codeGeneration: { strings: false, wasm: false },
  microtaskMode: 'afterEvaluate',
})
function moduleOf(source, identifier) {
  return new SourceTextModule(stripTypeScriptTypes(source), { context: realm, identifier })
}

async function setup({ source, sdk, config, map }) {
  const lib = moduleOf(sdk, 'sdk.ts')
  const agent = moduleOf(source, 'agent.ts')
  await agent.link((name) => {
    if (name !== './sdk.ts') throw Error('只能导入 ./sdk.ts')
    return lib
  })
  runInContext(
    `{
    const start = Date.now()
    globalThis.performance = { now: () => Date.now() - start }
    let seed = ${config.seed}
    Math.random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296)
  }`,
    realm,
  )
  await agent.evaluate({ timeout: config.timeMs })
  realm.agent = agent.namespace
  runInContext(
    `{
    if (typeof agent.init !== 'function' || typeof agent.act !== 'function') throw Error('需要导出 init 和 act')
    const result = agent.init(${JSON.stringify(map)}, ${JSON.stringify(config)})
    if (result?.then) throw Error('init 必须同步完成')
  }`,
    realm,
    { timeout: config.timeMs },
  )
}

// Scheduling delays from a busy host must not count as an agent's search.
// Older Node 24 releases only provide whole-process CPU accounting.
const usage = process.threadCpuUsage ?? process.cpuUsage
for await (const line of createInterface({ input: process.stdin })) {
  try {
    const packet = JSON.parse(line)
    let keys = null
    const before = performance.now()
    const cpu = usage()
    if (packet.config) await setup(packet)
    else {
      const result = runInContext(
        `{
        const keys = agent.act(${JSON.stringify(packet.state)}, {timeMs:${packet.timeMs}})
        if (!Array.isArray(keys) || keys.length !== 6) throw Error('act 必须返回 6 个按键的数组')
        JSON.stringify(keys)
      }`,
        realm,
        // Independent wall clock guard for blocking calls and endless loops.
        { timeout: 200 },
      )
      if (typeof result !== 'string' || result.length > 128) throw Error('act 返回无效')
      keys = JSON.parse(result)
    }
    const { user, system } = usage(cpu)
    const ms = packet.config ? performance.now() - before : (user + system) / 1000
    process.stdout.write(JSON.stringify({ keys, ms }) + '\n')
  } catch (e) {
    const error =
      e?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'
        ? '策略执行超时'
        : String(e?.message ?? e).slice(0, 500)
    process.stdout.write(JSON.stringify({ error }) + '\n')
    break
  }
}
