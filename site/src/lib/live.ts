import {
  bankHash,
  ensure,
  endpoint,
  sha,
  type Bank,
  type Experiment,
} from '../../../packages/engine/types.ts'
import { score, verify, usage } from '../../../packages/engine/score.ts'
import { assets, load, type Benchmark, type Run } from './data'
import type { Live, Library, PokerRecord } from './local'
import { parsePoker, POKER_ENGINE, POKER_SUITE } from '../../../packages/engine/poker.ts'
import { compatible } from '../../../packages/engine/blackbox/version.ts'
export async function loadBank(b: Benchmark) {
  const [questions, keys] = await Promise.all([
    load<Bank['questions']>(assets(b, 'questions.json')),
    load<Bank['keys']>(assets(b, 'scoring.json')),
  ])
  const bank = { questions, keys }
  ensure(
    b.hash === (await bankHash(b.id, b.dataset, bank)),
    '题库校验失败，可能站点已更新，请刷新重试。',
  )
  return bank
}
export function liveRecord(run: Experiment, bank: Bank, name: string): Live {
  return {
    kind: 'live',
    id: run.id,
    created: run.created,
    benchmark: run.benchmark,
    hash: run.hash,
    name,
    experiment: run,
    scored: score(bank, run),
  }
}
export function asRun(x: Live, name: string): Run {
  const r = x.experiment,
    results = Object.values(x.scored.results)
  return {
    id: x.id,
    model: r.config.model,
    name,
    date: new Date(r.created).toISOString().slice(0, 10),
    example: false,
    suite: r.suite,
    protocol: r.config.protocol,
    timeout_seconds: r.config.timeout,
    config: r.config,
    usage: usage(r),
    correct: results.filter((a) => a.correct).length,
    valid: results.filter((a) => a.valid).length,
    total: results.length,
    local: x.scored,
    ids: r.predictions.map((p) => p.id),
  }
}
// A prompt revision changes the question hash, but imported Poker scores are
// validated against the versioned engine and ordered public seed set.
export function matchesPoker(record: PokerRecord, b: Benchmark) {
  return (
    !!b.poker &&
    record.benchmark === b.id &&
    record.results.suite === POKER_SUITE &&
    record.results.engine === POKER_ENGINE
  )
}
export function pokerRecord(raw: unknown, b: Benchmark, name = ''): PokerRecord {
  ensure(b.poker, '请选择策略评测')
  const results = parsePoker(raw)
  return {
    id: crypto.randomUUID(),
    kind: 'poker',
    created: Date.now(),
    benchmark: b.id,
    hash: b.hash,
    name: name || results.strategy,
    results,
  }
}
export async function importRecord(raw: unknown, list: Benchmark[], lib: Library) {
  if ((raw as { kind?: string })?.kind === 'blackbox') {
    const target = list.find((b) => b.scoring === 'blackbox' && b.id === (raw as Experiment).benchmark)
    ensure(target, '未知黑盒评测')
    const { importBox } = await import('../components/blackbox/record')
    const record = await importBox(raw, target.puzzleHashes)
    ensure(!(await lib.find(record.id)), '此实验已经存在')
    ensure(await lib.update(record), '本地存储不可用')
    return compatible(record, target.puzzleHashes) ? 'current' : 'historical'
  }
  if ((raw as { suite?: string })?.suite === POKER_SUITE) {
    const target = list.find((b) => b.poker)
    ensure(target, '未知策略评测')
    ensure(await lib.update(pokerRecord(raw, target)), '本地存储不可用')
    return
  }
  const b = list.find(
    (b) =>
      b.id === (raw as Experiment)?.benchmark && b.execution === 'browser' && b.scoring !== 'blackbox',
  )
  ensure(b, '未知评测')
  const run = await verify(raw, b, true)
  ensure(!(await lib.find(run.id)), '此实验已经存在')
  const bank = await loadBank(b)
  ensure(await lib.update(liveRecord(run, bank, run.config.model + ' · 导入')), '本地存储不可用')
}
export async function execute(
  run: Experiment,
  b: Benchmark,
  base: string,
  key: string,
  name: string,
  lib: Library,
  ready: (w: Worker) => void,
  progress: (x: Live) => void,
) {
  ensure((await sha(endpoint(base))) === run.endpointHash, '续跑请使用原服务地址')
  const bank = await loadBank(b)
  const job = async () => {
    const stored = await lib.find(run.id)
    if (stored)
      ensure(
        stored.kind === 'live' && JSON.stringify(stored.experiment) === JSON.stringify(run),
        '实验已在其他页面更新，请刷新后重试',
      )
    const worker = new Worker(new URL('./experiment.worker.ts', import.meta.url), { type: 'module' })
    ready(worker)
    try {
      await new Promise<void>((resolve, reject) => {
        worker.onerror = () => reject(new Error('无法启动运行器，请刷新页面重试。'))
        worker.onmessage = async ({ data }) => {
          if (data.done) {
            resolve()
            return
          }
          if (data.error) {
            reject(new Error(data.error))
            return
          }
          try {
            const next = liveRecord(data.record, bank, name)
            ensure(await lib.update(next), '本地写入失败，已停止新的请求')
            progress(next)
            worker.postMessage('saved')
          } catch (error) {
            reject(error)
          }
        }
        worker.postMessage({
          run,
          dataset: { id: b.id, hash: b.hash, suites: b.suites },
          questions: bank.questions,
          base,
          key,
          assets: new URL(assets(b, ''), location.href).href,
        })
      })
    } finally {
      worker.terminate()
    }
  }
  ensure(navigator.locks, '当前浏览器不支持实验锁，请使用新版浏览器或 CLI。')
  await navigator.locks.request('llmbench-' + run.id, { ifAvailable: true }, async (lock) => {
    ensure(lock, '其他页面正在运行该实验')
    await job()
  })
}
