import type { Profile, QuestionRef, ResultRow, TestRun, Evaluation } from './types.ts'

/** An imported claim cannot displace an independently computed grade. */
export function currentEvaluation(history: Evaluation[]) {
  return history.filter((e) => e.source !== 'imported').at(-1) ?? history.at(-1)
}

export function sameQuestion(a: QuestionRef, b: QuestionRef) {
  return a.id === b.id && a.version === b.version && a.contentHash === b.contentHash
}

export interface ComparisonCell {
  score: number
  count: number
  attemptIds: string[]
}
export interface Comparison {
  profile: Profile
  cells: Record<string, ComparisonCell>
  coverage: number
  score?: number
}

export function compareResults(
  runs: TestRun[],
  rows: ResultRow[],
  ids: string[],
  metric: 'mean' | 'first' = 'mean',
  refs?: QuestionRef[],
): Comparison[] {
  const profiles = new Map<string, Comparison>()
  const byRun = new Map(runs.map((run) => [run.id, run]))
  const selected = new Set(ids)
  const current = new Map(
    (refs ?? runs.flatMap((run) => run.questions).sort((a, b) => a.version - b.version)).map(
      (q) => [q.id, q],
    ),
  )
  for (const row of [...rows].sort(
    (a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id),
  )) {
    const run = byRun.get(row.runId)
    const id = row.questionId
    const q = run?.questions.find((q) => q.id === id)
    const ref = current.get(id)
    if (!run || !selected.has(id) || !ref || !q || !sameQuestion(q, ref)) continue
    const group = profiles.get(run.profile.id) ?? {
      profile: run.profile,
      cells: {} as Record<string, ComparisonCell>,
      coverage: 0,
    }
    profiles.set(run.profile.id, group)
    const evaluation = row.evaluation
    if (!evaluation?.grade || evaluation.source === 'imported') continue
    if ('gradingHash' in ref && !evaluation.graderVersion.endsWith('-' + ref.gradingHash)) continue
    const { score, maxScore } = evaluation.grade
    const cell = (group.cells[id] ??= { score: 0, count: 0, attemptIds: [] })
    if (metric === 'mean')
      cell.score = (cell.score * cell.count + score / maxScore) / (cell.count + 1)
    else if (!cell.count) cell.score = score / maxScore
    cell.count++
    cell.attemptIds.push(row.id)
  }
  for (const p of profiles.values()) {
    p.coverage = Object.keys(p.cells).length
    if (p.coverage && p.coverage === selected.size)
      p.score = Object.values(p.cells).reduce((sum, c) => sum + c.score, 0) / p.coverage
  }
  return Array.from(profiles.values()).sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
}

export function resultsCsv(runs: TestRun[], rows: ResultRow[]) {
  const byRun = new Map(runs.map((r) => [r.id, r]))
  const data = rows.map((r) => {
    const run = byRun.get(r.runId)!
    const q = run.questions.find((q) => q.id === r.questionId)!
    const grade = r.evaluation?.grade
    return [
      r.id,
      r.runId,
      q.id,
      q.version,
      q.contentHash,
      run.profile.mode,
      run.profile.model,
      r.profileId,
      r.status,
      r.termination,
      grade?.score,
      grade?.maxScore,
      grade?.metrics?.programAccuracy,
      r.evaluation?.source,
      r.evaluation?.graderVersion,
      r.elapsedSeconds,
      r.usage.turns,
      r.usage.toolCalls,
      r.usage.input,
      r.usage.output,
      new Date(r.startedAt).toISOString(),
    ]
  })
  return (
    '\uFEFF' +
    [
      [
        '作答 ID',
        '批次 ID',
        '题号',
        '版本',
        '题目摘要',
        '运行模式',
        '模型',
        '配置 ID',
        '状态',
        '结束原因',
        '得分',
        '满分',
        '程序正确率',
        '评分来源',
        '评分器版本',
        '用时（秒）',
        '轮次',
        '工具调用',
        '输入 Token',
        '输出 Token',
        '开始时间',
      ],
      ...data,
    ]
      .map((row) =>
        row
          .map((v) => {
            const text = String(v ?? '')
            return '"' + (/^\s*[=+@-]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
          })
          .join(','),
      )
      .join('\r\n')
  )
}
