import { z } from 'zod'
import { canonical, ensure } from '../../../../packages/engine/types.ts'
import { advance, decode, fresh, hiddenFor } from '../../../../packages/engine/blackbox/protocol.ts'
import {
  compatible,
  fixedPaperHash,
  selectionVersion,
} from '../../../../packages/engine/blackbox/version.ts'
import { puzzles } from './registry'
import type { BoxRecord } from '../../lib/local'
import { checkCode } from './judge'

const tokens = z.int().nonnegative().nullable()
const maxQueries = Math.max(...puzzles.map((p) => p.limit))
const trial = z.strictObject({
  id: z.string(),
  sealed: z.boolean(),
  paper: z
    .strictObject({ tests: z.array(z.unknown()).length(4), hidden: z.array(z.unknown()).length(64) })
    .optional(),
  seconds: z.number().nonnegative(),
  log: z.array(z.strictObject({ input: z.unknown(), output: z.unknown() })).max(maxQueries),
  attempts: z
    .array(z.strictObject({ input: tokens, output: tokens }))
    .min(1)
    .max(maxQueries + 1),
  error: z.string().max(500).optional(),
  raw: z.string().max(40000).optional(),
  submission: z.unknown().optional(),
  code: z.unknown().optional(),
})
const format = z.strictObject({
  kind: z.literal('blackbox'),
  id: z.uuid(),
  name: z.string().min(1).max(200),
  benchmark: z.string(),
  hash: z.string(),
  puzzleHashes: z.record(z.string(), z.string()).optional(),
  created: z.int().positive(),
  model: z.string().min(1).max(160),
  timeout: z.int().min(1).max(3600),
  effort: z.string().max(40),
  ids: z.array(z.string()).min(1).max(puzzles.length),
  trials: z.array(trial).max(puzzles.length),
})
// Rebuild the observed outputs and run the solution again. Never trust an imported score.
export async function importBox(
  raw: unknown,
  current: Record<string, string> | undefined,
): Promise<BoxRecord> {
  const data = format.parse(raw)
  const legacy = data.hash === fixedPaperHash
  ensure(data.trials.length === data.ids.length, '需要本题库的完整记录')
  ensure(compatible(data, current), '实验题目版本与当前题库不符')
  if (data.puzzleHashes) {
    const version = await selectionVersion(data.ids, current)
    ensure(data.hash === version.hash, '题组校验失败')
  }
  const record: BoxRecord = { ...data, trials: [] }
  for (const [i, t] of data.trials.entries()) {
    const p = puzzles.find((q) => q.id === t.id)
    ensure(p && t.id === data.ids[i], '题号不匹配')
    let state = fresh()
    for (const entry of t.log) state = advance(p, state, { name: 'query', input: entry.input })
    ensure(canonical(state.log) === canonical(t.log), '查询记录不匹配')
    if (t.sealed && !state.sealed) state = advance(p, state, { name: 'get_tests' })
    if (legacy) delete state.paper
    ensure(canonical(state.paper ?? null) === canonical(t.paper ?? null), '记录中的试卷与查询历史不符')
    const requests = state.log.length + Number(state.sealed && state.log.length < p.limit) + 1
    ensure(state.sealed === t.sealed && requests === t.attempts.length, '调用次数不匹配')
    const base = { id: p.id, attempts: t.attempts, seconds: t.seconds, ...state }
    if (t.error) {
      ensure(!t.submission && !t.code, '异常记录不可包含成绩')
      record.trials.push({ ...base, error: t.error, raw: t.raw })
    } else {
      ensure(t.sealed && t.seconds <= data.timeout, '未正常交卷')
      const submission = decode(p, JSON.stringify(t.submission))
      record.trials.push({ ...base, submission })
    }
  }
  for (const t of record.trials)
    if (t.submission) {
      const p = puzzles.find((q) => q.id === t.id)!
      t.code = await checkCode(hiddenFor(p, t), t.submission.solution, new AbortController().signal)
    }
  return record
}
