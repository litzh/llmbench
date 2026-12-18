import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import {
  parsePoker,
  pokerSeeds,
  POKER_ENGINE,
  POKER_SUITE,
  POKER_TASK_VERSION,
  summarizePoker,
} from '../../packages/engine/poker.ts'
import { parseManifest, start } from './kit/process.mjs'
import { engineRoot, engineAt, game, limits } from './session.mjs'
import { defaultState, openQuota } from './quota.mjs'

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
      'npm run poker -- --agent <提交目录> --out <新目录> [--mode smoke|dev|paired] [--workers 1..16] [--engine <引擎根目录>]\n默认使用内置引擎。smoke/dev 需要 --model <模型 ID>，共享 1,000 局开发额度，可设 --games 1..1000、--startup-ms、--timeout-ms、--game-ms。paired 固定为 1,000 局，预算不可变。',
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
  const parsed = parseManifest(read(join(agent, 'agent.json')))
  const count =
    mode === 'paired' ? pokerSeeds().length : number('games', mode === 'smoke' ? 3 : 100, 1000)
  if (mode !== 'paired' && !v.model) throw Error('开发组需要 --model <模型 ID>，与黑盒服务共用开发额度')
  return {
    mode,
    engine,
    agent,
    out: resolve(v.out),
    count,
    model: v.model,
    state: v.state || defaultState,
    ...parsed,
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
  mkdirSync(resolve(opts.out, '..'), { recursive: true })
  // Never overwrite a previous experiment, including a partial one.
  mkdirSync(opts.out, { mode: 0o700 })
  let seeds, quota
  if (opts.mode === 'paired') seeds = pokerSeeds()
  else {
    const ledger = openQuota(opts.state, opts.model)
    try {
      const batch = ledger.reserve(opts.count)
      quota = batch.quota
      seeds = pokerSeeds(true).slice(batch.offset, batch.offset + opts.count)
      console.error('开发额度剩余', quota.remaining, '局')
    } finally {
      ledger.close()
    }
  }
  const started = performance.now()
  const rows = new Array(seeds.length)
  let cursor = 0,
    completed = 0
  async function worker() {
    let engine
    try {
      while (cursor < rows.length) {
        const i = cursor++
        engine ??= engineAt(opts.engine)
        rows[i] = await game(engine, seeds[i], () => start(opts.command, opts.agent), opts.limits)
        if (['engine_error', 'client_error', 'timeout'].includes(rows[i].row.status)) {
          engine.stop()
          engine = undefined
        }
        completed++
        if (completed % 100 === 0) console.error(completed + ' / ' + rows.length)
      }
    } finally {
      engine?.stop()
    }
  }
  await Promise.all(Array.from({ length: opts.workers }, worker))
  const games = rows.map((x) => x.row)
  const distribution = {}
  for (const g of games) distribution[g.status] = (distribution[g.status] ?? 0) + 1
  const summary = summarizePoker({ games })
  const report = {
    taskVersion: POKER_TASK_VERSION,
    mode: opts.mode,
    quota,
    strategy: opts.name,
    engine: POKER_ENGINE,
    workers: opts.workers,
    limitsMs: opts.limits,
    elapsedMs: Math.round(performance.now() - started),
    decisionMs: Math.round(rows.reduce((n, x) => n + x.decisionMs, 0)),
    summary,
    distribution,
    games,
    diagnostics: rows.flatMap((x) => (x.diagnostic ? [x.diagnostic] : [])).slice(0, 10),
  }
  function write(file, data) {
    writeFileSync(join(opts.out, file), JSON.stringify(data, null, 2) + '\n', {
      mode: 0o600,
      flag: 'wx',
    })
  }
  write('report.json', report)
  console.log(
    JSON.stringify({ mode: opts.mode, distribution, summary, elapsedMs: report.elapsedMs }, null, 2),
  )
  if (opts.mode === 'paired' && !distribution.engine_error && !distribution.client_error) {
    write(
      'results.json',
      parsePoker({ version: 1, suite: POKER_SUITE, engine: POKER_ENGINE, strategy: opts.name, games }),
    )
    console.log('网站导入文件已生成于', join(opts.out, 'results.json'))
  }
  if (summary.completed !== games.length) {
    console.error('存在异常对局，请检查本地 report.json。')
    process.exitCode = 1
  }
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
