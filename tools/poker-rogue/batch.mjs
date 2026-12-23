import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  parsePoker,
  pokerSeeds,
  POKER_ENGINE,
  POKER_SUITE,
  POKER_TASK_VERSION,
  summarizePoker,
} from '../../packages/engine/poker.ts'
import { engineAt, game } from './session.mjs'
import { openQuota } from './quota.mjs'

// The caller owns the policy sandbox and supplies a fresh policy per game.
// Hosts using Docker must wait for every worker before removing staged files.
export async function runBatch(opts, { name, withPolicy }) {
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
  let failure
  let cursor = 0,
    completed = 0
  async function worker() {
    let engine
    try {
      while (!failure && cursor < rows.length) {
        const i = cursor++
        engine ??= engineAt(opts.engine)
        rows[i] = await withPolicy((launch) => game(engine, seeds[i], launch, opts.limits))
        const { row } = rows[i]
        if (opts.actionsDir && ['win', 'loss'].includes(row.status)) {
          const { actions } = await engine.request('export_replay')
          if (actions?.length !== row.steps) throw Error('引擎动作数与正式结果不符')
          writeFileSync(join(opts.actionsDir, row.seed + '.json'), JSON.stringify(actions), {
            mode: 0o600,
            flag: 'wx',
          })
        }
        if (['engine_error', 'client_error', 'timeout'].includes(rows[i].row.status)) {
          engine.stop()
          engine = undefined
        }
        completed++
        opts.onProgress?.(completed, rows.length)
      }
    } catch (error) {
      failure ??= error
    } finally {
      engine?.stop()
    }
  }
  await Promise.all(Array.from({ length: opts.workers }, worker))
  if (failure) throw failure
  const games = rows.map((x) => x.row)
  const distribution = {}
  for (const g of games) distribution[g.status] = (distribution[g.status] ?? 0) + 1
  const summary = summarizePoker({ games })
  const report = {
    taskVersion: POKER_TASK_VERSION,
    mode: opts.mode,
    quota,
    strategy: name,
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
  if (opts.mode === 'paired' && !distribution.engine_error && !distribution.client_error) {
    write(
      'results.json',
      parsePoker({ version: 1, suite: POKER_SUITE, engine: POKER_ENGINE, strategy: name, games }),
    )
  }
  return report
}
