import { gradeMaze, summarizeMaze } from './switchmaze/score.ts'
import { reconstruct } from './geometry.ts'
import {
  ensure,
  experimentSchema,
  sha,
  type Bank,
  type Key,
  type Grade,
  type Prediction,
  type ScoredRun,
  type Experiment,
  type Answer,
  type Event,
  type Dataset,
} from './types.ts'
export const invalid = (status: string): Grade => ({ valid: false, correct: false, status })
function unwrap(value: string) {
  for (const [a, b] of [
    ['**', '**'],
    ['`', '`'],
    ['(', ')'],
    ['[', ']'],
  ])
    if (value.startsWith(a) && value.endsWith(b)) value = value.slice(a.length, -b.length).trim()
  return value
}
export function grade(key: Key, raw: string): Grade {
  if (key.maze) return gradeMaze(key.maze, raw)
  const text = raw.trim()
  if (!text) return invalid('empty_response')
  if (key.points) return reconstruct(key.points, text)
  if (!key.labels) {
    const correct = text === key.answer.trim()
    return { correct, valid: true, status: correct ? 'correct' : 'incorrect' }
  }
  const last = unwrap(
    text
      .split(/\r?\n/)
      .at(-1)!
      .trim()
      .toUpperCase()
      .replace(/[。.]+$/, ''),
  )
  const value = unwrap(last.replace(/^(?:答案|ANSWER)\s*[:：]\s*/, ''))
  if (!key.labels.includes(value)) {
    const tokens = value.match(/(?<![A-Z])(?:YES|NO|[A-D])(?![A-Z])/g) ?? []
    return invalid(
      tokens.filter((t) => key.labels!.includes(t)).length > 1 ? 'ambiguous_answer' : 'syntax_error',
    )
  }
  const correct = value === key.answer
  return { valid: true, correct, status: correct ? 'correct' : 'incorrect', predicted: [value] }
}
export function checkTrace(events: Event[], latency: number, timeout: number) {
  let last = 0
  ensure(events.length <= 8, '检查点超过上限')
  for (const e of events) {
    ensure(
      e.elapsed_seconds >= last &&
        e.elapsed_seconds <= latency &&
        e.elapsed_seconds < timeout &&
        last < timeout * 0.95,
      '检查点顺序或时间错误',
    )
    last = e.elapsed_seconds
  }
}
export function scoreOne(
  key: Key,
  p: Prediction,
  protocol: 'strict' | 'checkpoint',
  timeout: number,
): Answer {
  const cp = protocol === 'checkpoint'
  ensure(cp || !p.checkpoints.length, 'Strict 不接受检查点')
  ensure(
    !cp || (p.latency_seconds <= timeout && (p.status !== 'ok' || p.latency_seconds < timeout)),
    '超时后不能提交',
  )
  checkTrace(p.checkpoints, p.latency_seconds, timeout)
  const events = p.checkpoints.map((e) => ({ ...e, ...(e.answer == null ? {} : grade(key, e.answer)) }))
  const recovery = cp && p.status === 'timeout' ? events.findLast((e) => e.valid) : undefined
  const response = recovery?.answer ?? p.response
  return {
    seconds: p.latency_seconds,
    response,
    ...(recovery || p.status === 'ok' ? grade(key, response) : invalid(p.status)),
    ...(cp ? { checkpoints: events, timed_out: p.status === 'timeout', recovered: !!recovery } : {}),
  }
}
export function score(bank: Bank, run: Experiment): ScoredRun {
  const { protocol, timeout } = run.config
  const results = Object.fromEntries(
    run.predictions.map((p) => [p.id, scoreOne(bank.keys[p.id], p, protocol, timeout)]),
  )
  if (run.benchmark === 'switchmaze') return { results, maze: summarizeMaze(bank.questions, results) }
  const rows = Object.values(results)
  const n = rows.length
  if (protocol === 'strict' || !n) return { results }
  const first: number[] = [],
    gains: number[] = []
  const cutoffs = [...new Set([30, 60, 120, 300, 600, timeout].filter((s) => s <= timeout))]
  const curve = cutoffs.map((seconds) => ({ seconds, correct: 0, accuracy: 0 }))
  for (const row of rows) {
    const saved = row.checkpoints!.filter((e) => e.valid)
    if (saved.length) first.push(saved[0].elapsed_seconds)
    else if (row.valid) first.push(row.seconds)
    if (saved.length && row.valid && !row.timed_out)
      gains.push(Number(row.correct) - Number(saved[0].correct))
    for (const t of curve) {
      if (
        row.seconds <= t.seconds
          ? row.correct
          : saved.findLast((e) => e.elapsed_seconds <= t.seconds)?.correct
      )
        t.correct++
      t.accuracy = t.correct / n
    }
  }
  first.sort((a, b) => a - b)
  return {
    results,
    checkpoint: {
      budget_curve: curve,
      checkpoint_coverage: rows.filter((r) => r.checkpoints!.some((e) => e.answer != null)).length / n,
      first_answer_seconds: first.length
        ? (first[Math.floor((first.length - 1) / 2)] + first[Math.floor(first.length / 2)]) / 2
        : null,
      timeouts: rows.filter((r) => r.timed_out).length,
      recovered: rows.filter((r) => r.recovered).length,
      final_accuracy: rows.filter((r) => r.correct && !r.timed_out).length / n,
      budget_accuracy: rows.filter((r) => r.correct).length / n,
      revision_count: gains.length,
      revision_gain: gains.length ? gains.reduce((a, b) => a + b, 0) / gains.length : null,
    },
  }
}
// Always validate raw records before importing, resuming or publishing them. Never accept client-supplied scores.
export async function verify(raw: unknown, b: Dataset, complete = false) {
  const r = experimentSchema.parse(raw)
  ensure(r.hash === b.hash && r.benchmark === b.id, '评测或题库版本不一致')
  if (b.id === 'switchmaze')
    ensure(r.config.protocol === 'strict' && r.config.retries === 0, 'Switch Maze 只支持 Strict 单轮测试，不能自动重试')
  const suite = b.suites.find((s) => s.id === r.suite)
  ensure(
    suite &&
      r.ids.every((id) => suite.ids.includes(id)) &&
      new Set(r.ids).size === r.ids.length &&
      (await sha(r.ids)) === r.suiteHash,
    '题组或题号不匹配',
  )
  const all = [...r.active, ...r.predictions]
  ensure(
    new Set(all.map((p) => p.id)).size === all.length && all.every((p) => r.ids.includes(p.id)),
    '重复或未知题号',
  )
  for (const p of all) {
    ensure(r.config.protocol === 'checkpoint' || !p.checkpoints.length, 'Strict 不接受检查点')
    checkTrace(
      p.checkpoints,
      'latency_seconds' in p ? Number(p.latency_seconds) : r.config.timeout,
      r.config.timeout,
    )
  }
  if (complete || r.state === 'completed')
    ensure(r.state === 'completed' && r.predictions.length === r.ids.length, '实验尚未完成')
  return r
}
export function usage(r: Experiment) {
  const attempts = [...r.predictions, ...r.active].flatMap((p) => p.attempts)
  const input = attempts.reduce((s, a) => s + (a.input ?? 0), 0),
    output = attempts.reduce((s, a) => s + (a.output ?? 0), 0)
  const unmetered = attempts.filter((a) => a.input == null || a.output == null).length
  const { inputPrice, outputPrice } = r.config
  return {
    requests: attempts.length,
    unmetered_requests: unmetered,
    total_tokens: unmetered === attempts.length ? null : input + output,
    elapsed_seconds: r.elapsed,
    input_tokens: input,
    output_tokens: output,
    cost_usd:
      inputPrice != null && outputPrice != null && !unmetered
        ? (input * inputPrice + output * outputPrice) / 1e6
        : null,
  }
}
