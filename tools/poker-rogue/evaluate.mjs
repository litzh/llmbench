import { readFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { pokerSeeds } from '@llmbench/engine/poker'
import { runBatch } from './batch.mjs'
import { parseManifest, start } from 'poker-rogue-engine/runner/process'
import { engineRoot, limits } from './session.mjs'
import { defaultState } from './quota.mjs'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
function options() {
  const names = [
    'mode',
    'model',
    'state',
    'engine',
    'agent',
    'out',
    'games',
    'workers',
    'startup-ms',
    'timeout-ms',
    'game-ms',
  ]
  const { values: v } = parseArgs({
    options: {
      ...Object.fromEntries(names.map((k) => [k, { type: 'string' }])),
      help: { type: 'boolean' },
    },
  })
  if (v.help) {
    console.log(
      'npm run poker -- --agent <提交目录> --out <新目录> [--mode smoke|dev|paired] [--workers 1..16] [--engine <引擎根目录>]\n引擎按 --engine、ENGINE_ROOT、锁定依赖的顺序选择。锁定依赖首次使用时在本地编译。\nsmoke/dev 需要 --model <模型 ID>，共享 1,000 局开发额度，可设 --games 1..1000、--startup-ms、--timeout-ms、--game-ms。paired 固定为 1,000 局，预算不可变。',
    )
    process.exit(0)
  }
  const mode = z.enum(['smoke', 'dev', 'paired']).parse(v.mode ?? 'smoke')
  if (!v.agent || !v.out) throw Error('请指定 --agent 和 --out。使用 --help 查看用法。')
  if (mode === 'paired' && ['games', 'startup-ms', 'timeout-ms', 'game-ms'].some((k) => k in v))
    throw Error('paired 对照组不允许调整局数或时限')
  const number = (key, fallback, max = 600000) =>
    z.coerce
      .number()
      .int()
      .min(1)
      .max(max)
      .parse(v[key] ?? fallback)
  const engine = engineRoot(v.engine)
  const agent = resolve(v.agent)
  const count =
    mode === 'paired' ? pokerSeeds().length : number('games', mode === 'smoke' ? 3 : 100, 1000)
  if (mode !== 'paired' && !v.model)
    throw Error('开发组需要 --model <模型 ID>，与黑盒服务共用开发额度')
  return {
    mode,
    engine,
    agent,
    out: resolve(v.out),
    count,
    model: v.model,
    state: v.state || defaultState,
    workers: Math.min(count, number('workers', 2, 16)),
    limits: {
      first: number('startup-ms', limits.first),
      step: number('timeout-ms', limits.step),
      game: number('game-ms', limits.game),
    },
  }
}

async function main() {
  const opts = options()
  opts.onProgress = (done, total) => {
    if (done % 100 === 0) console.error(done + ' / ' + total)
  }
  let report
  if (opts.mode === 'paired') {
    const { withFormalSubmission } = await import('@llmbench/publishing/poker-formal')
    report = await withFormalSubmission(
      { submissionDir: opts.agent, outDir: dirname(opts.out) },
      (player) => runBatch(opts, player),
    )
  } else {
    const { name, command } = parseManifest(read(join(opts.agent, 'agent.json')))
    report = await runBatch(opts, {
      name,
      withPolicy: (run) => run(() => start(command, opts.agent)),
    })
  }
  const { distribution, summary, games } = report
  console.log(
    JSON.stringify(
      { mode: opts.mode, distribution, summary, elapsedMs: report.elapsedMs },
      null,
      2,
    ),
  )
  if (opts.mode === 'paired' && !distribution.engine_error && !distribution.client_error)
    console.log('网站导入文件已生成于', join(opts.out, 'results.json'))
  if (summary.completed !== games.length) {
    console.error('存在异常对局，请检查本地 report.json。')
    process.exitCode = 1
  }
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
