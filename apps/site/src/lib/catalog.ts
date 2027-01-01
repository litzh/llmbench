import { readFileSync } from 'node:fs'
import { aggregateQuestion, type QuestionScore, type PublishedAttempt } from './leaderboard'
import type { QuestionCatalog } from '@llmbench/questions'
import type { PublicProfile } from '@llmbench/publishing/question-results'
import type { Catalog } from './data'
import { formatModel } from './model'

// The CLI replaces public/data while the dev server may still be running.
// Read the hashes alongside each render so they match the latest question files.
export function loadCatalog(): Catalog {
  const catalog: Catalog = JSON.parse(readFileSync('public/data/catalog.json', 'utf8'))
  if (catalog.version !== 1) throw new Error('请更新网站数据契约')
  // Only the site's view of a run includes its effort in the display name.
  for (const benchmark of catalog.benchmarks)
    for (const run of benchmark.runs)
      run.name = formatModel(run.name, run.effort || run.config?.effort)
  return catalog
}
// Only the leaderboard needs this index. Do not embed answers, traces or model
// settings in the site's page props.
export function loadQuestionScores(): QuestionScore[] {
  const read = <T>(path: string): T =>
    JSON.parse(readFileSync('public/data/' + path + '.json', 'utf8'))
  const scores = read<{ questions: { id: string; current: number }[] }>('question-results/catalog')
  if (!scores.questions.length) return []
  const questions = new Map(
    read<QuestionCatalog>('questions/catalog').questions.map((q) => [q.id, q]),
  )
  const profiles = new Map(read<PublicProfile[]>('question-results/profiles').map((p) => [p.id, p]))
  return scores.questions.flatMap(({ id, current }) => {
    const q = questions.get(id)
    if (!current || !q) return []
    const source = q.source?.split('/')[0]
    const project = source === 'mrbench-structures' || source === 'blackbox' ? source : 'questions'
    return aggregateQuestion(read<PublishedAttempt[]>('question-results/questions/' + id)).map(
      (row) => ({
        ...row,
        project,
        title: q.title,
        effort: profiles.get(row.profile)?.options.effort ?? '',
      }),
    )
  })
}
