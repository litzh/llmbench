import { canonical, ensure } from '../../../../packages/engine/types.ts'
import { advance, decode, fresh, hiddenFor } from '../../../../packages/engine/blackbox/protocol.ts'
import { compatible } from '../../../../packages/engine/blackbox/version.ts'
import {
  gradeAnswers,
  parseRecord,
  snapshot,
  type BoxRecord,
} from '../../../../packages/engine/blackbox/record.ts'
import { puzzles } from './registry'
import { checkCode } from './judge'

export async function importBox(
  raw: unknown,
  current: Record<string, string> | undefined,
): Promise<BoxRecord> {
  const data = await parseRecord(raw)
  if (!compatible(data, current)) return data

  // Only current imports are replayed. Rebuild the snapshot and both scores locally.
  const selected = data.ids.map((id) => puzzles.find((p) => p.id === id)!)
  data.questions = selected.map((p, i) => {
    ensure(data.questions[i].limit === p.limit, '查询额度不匹配')
    return snapshot(p, data.timeout)
  })
  for (const [i, t] of data.trials.entries()) {
    const p = selected[i]
    let state = fresh()
    for (const entry of t.log) state = advance(p, state, { name: 'query', input: entry.input })
    ensure(canonical(state.log) === canonical(t.log), '查询记录不匹配')
    if (t.sealed && !state.sealed) state = advance(p, state, { name: 'get_tests' })
    ensure(
      canonical(state.paper ?? null) === canonical(t.paper ?? null),
      '记录中的试卷与查询历史不符',
    )
    ensure(state.sealed === t.sealed, '领卷状态不匹配')
    if (t.submission) {
      t.submission = decode(p, JSON.stringify(t.submission))
      t.grading = gradeAnswers(p, state, t.submission.answers)
    }
  }
  for (const [i, t] of data.trials.entries()) {
    if (t.submission) {
      t.code = await checkCode(
        hiddenFor(selected[i], t),
        t.submission.solution,
        new AbortController().signal,
      )
    }
  }
  return data
}
