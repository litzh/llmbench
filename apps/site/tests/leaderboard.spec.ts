import { expect, test } from '@playwright/test'
import {
  aggregateQuestion,
  projectEntry,
  questionEntry,
  rankEntries,
  type PublishedAttempt,
} from '../src/lib/leaderboard'
import type { Benchmark, Run } from '../src/lib/data'

const base: Benchmark = {
  id: 'mrbench-structures',
  title: 'MRBench',
  topic: '空间推理',
  category: 'formal',
  description: '',
  method: '',
  cover: false,
  dataset: 'test',
  hash: 'hash',
  execution: 'browser',
  scoring: 'mrbench',
  runs: [],
  count: 2,
  suites: [{ id: 'main', title: '两题', ids: ['a', 'b'], hash: 'hash' }],
}
function run(model: string, correct: number) {
  return {
    model,
    name: model,
    date: '2026-01-01',
    id: model,
    suite: 'main',
    example: false,
    protocol: 'strict',
    total: 2,
    correct,
  } satisfies Run
}

function attempt(
  profileId: string,
  score: number,
  startedAt = 1,
  current = true,
): PublishedAttempt {
  return {
    id: 'id-' + startedAt,
    profileId,
    modelId: 'same-model',
    questionId: 'Q0001',
    startedAt,
    current,
    version: 1,
    contentHash: 'hash',
    executionId: 'test',
    source: 'managed',
    status: 'submitted',
    digest: 'test',
    usage: { input: 10, output: 10, turns: 1, toolCalls: 0 },
    elapsedSeconds: 1,
    evaluation: {
      attemptId: 'id-' + startedAt,
      source: 'verified',
      graderVersion: 'grader',
      score,
      maxScore: 2,
      passed: score === 2,
    },
  }
}

test('每题只统计当前版本的复判成绩，同配置多次作答取平均，不同配置分别参评', () => {
  const attempts = [
    attempt('a', 1, 0),
    attempt('a', 2, Date.UTC(2026, 4, 8)),
    attempt('b', 0),
    attempt('c', 2, 3, false),
    attempt('a', 0, 4, false),
  ]
  const scores = aggregateQuestion(attempts)
  expect(scores).toHaveLength(2)
  expect(scores[0]).toMatchObject({ profile: 'a', date: '2026-05-08', score: 0.75, count: 2 })
  expect(scores[1]).toMatchObject({ profile: 'b', score: 0, count: 1 })
  const entries = scores.map((s) =>
    questionEntry({ ...s, title: '测试', project: 'blackbox', effort: '' }, 'same-model'),
  )
  expect(rankEntries(entries).rows.map((r) => r.score)).toEqual([100, 0])
})

test('专项排除演示、参考实现、个人试验和主观作品，重复提交保留最好结果', () => {
  const a = run('a', 2)
  for (const other of [{ example: true }, { reference: true }, { local: {} as Run['local'] }])
    expect(projectEntry(base, { ...a, ...other })).toBeUndefined()
  expect(projectEntry({ ...base, scoring: 'manual' }, a)).toBeUndefined()
  const best = projectEntry(base, a)!
  const { standings, rows } = rankEntries([
    projectEntry(base, run('a', 0))!,
    best,
    projectEntry(base, run('b', 1))!,
    projectEntry(base, { ...a, effort: 'high' })!,
  ])
  expect(standings).toHaveLength(3)
  expect(standings[0].entry).toBe(best)
  expect(rows.map((r) => [r.rank, r.score])).toEqual([
    [1, 75],
    [1, 75],
    [3, 0],
  ])
})

test('相同题号按集合比较，不混排协议、题组、题目范围或限时不同的成绩', () => {
  const a = projectEntry(base, run('a', 2))!
  const b = run('b', 0)
  expect(projectEntry(base, { ...b, ids: ['b', 'a'] })!.track).toBe(a.track)
  for (const entry of [
    projectEntry(base, { ...b, suite: 'other' }),
    projectEntry(base, { ...b, ids: ['a'] }),
    projectEntry(base, { ...b, protocol: 'checkpoint' }),
    projectEntry(base, { ...b, timeout_seconds: 60 }),
  ]) {
    const { rows, standings } = rankEntries([a, entry!])
    expect(rows).toHaveLength(0)
    expect(standings).toHaveLength(2)
    expect(standings.every((s) => s.points === undefined)).toBe(true)
  }
})

test('低值优先的指标按升序排，先在项目内平均，再跨项目等权平均，缺席项不计', () => {
  const speed: Benchmark = {
    ...base,
    id: 'blackbox',
    execution: 'external',
    scoring: 'metrics',
    metrics: {
      primary: 'seconds',
      order: 'asc',
      columns: [{ key: 'seconds', label: '时间', format: 'duration' }],
    },
  }
  const entries = ['a', 'b'].flatMap((name, i) => {
    const r = run(name, 2 - i)
    return [
      projectEntry(base, { ...r, ids: ['a'] })!,
      projectEntry(base, { ...r, ids: ['b'] })!,
      projectEntry(speed, { ...r, protocol: 'external', metrics: { seconds: 2 - i } })!,
    ]
  })
  const { rows } = rankEntries([
    ...entries,
    projectEntry({ ...base, id: 'switchmaze' }, run('a', 2))!,
  ])
  expect(
    rows.map(({ score, rank, projects, tracks, wins }) => [rank, score, projects, tracks, wins]),
  ).toEqual([
    [1, 50, 2, 3, 2],
    [1, 50, 2, 3, 1],
  ])
})

test('综合榜与项目成绩仅收录三项正式测试，排除归档版本、趣味项目和基础题', () => {
  const result = run('a', 2)
  for (const id of ['switchmaze', 'blackbox', 'mrbench-structures']) {
    expect(projectEntry({ ...base, id }, result)?.project).toBe(id)
  }
  for (const id of [
    'questions',
    'mrbench',
    'mrbench-hard',
    'mrbench-projection',
    'switchrun',
    'poker-rogue',
    'poker-challenge',
    'strudel-ear',
    'cast-infinity',
  ]) {
    expect(projectEntry({ ...base, id }, result)).toBeUndefined()
  }
  expect(projectEntry({ ...base, category: 'fun' }, result)).toBeUndefined()
  const [question] = aggregateQuestion([attempt('a', 1)])
  const entries = ['questions', 'switchrun', 'mrbench-hard', 'switchmaze'].flatMap((project) =>
    ['a', 'b'].map((profile) =>
      questionEntry({ ...question, project, profile, title: '单题', effort: '' }, profile),
    ),
  )
  const { standings, rows } = rankEntries(entries)
  expect(standings.map((s) => s.entry.project)).toEqual(['switchmaze', 'switchmaze'])
  expect(rows.map((r) => r.projects)).toEqual([1, 1])
})
