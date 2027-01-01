import { useEffect, useState } from 'react'
import { ArrowUpRight, ChevronDown, History } from 'lucide-react'
import { compatible } from '@llmbench/blackbox/version'
import { matchesDataset } from '@llmbench/engine/types'
import {
  base,
  benchUrl,
  label,
  load,
  runData,
  sec,
  type Answer,
  type Benchmark,
  type Item,
  type ScoredRun,
} from '../../lib/data'
import type { Library } from '../../lib/local'
import type { FormalQuestion } from '../../lib/formalQuestions'
import type { PublishedAttempt } from '../../lib/leaderboard'
import { useModelLabels } from '../../lib/model'
import './records.css'

interface Props {
  b: Benchmark
  lib: Library
  row: FormalQuestion
  paper: Item
}
interface Entry {
  key: string
  name: string
  date: string
  detail: string
  result: string
  passed: boolean
  href?: string
  attempt?: PublishedAttempt
}

function answerEntry(b: Benchmark, row: FormalQuestion, run: string, a: Answer) {
  const params = new URLSearchParams({ run, case: row.nativeId })
  if (b.scoring === 'mrbench') params.set('compare', '-')
  const m = a.maze
  return {
    href: benchUrl(b.id) + '?' + params,
    detail: m
      ? m.deadStep
        ? (m.hidden ? '隐蔽死局' : '死局') + ' · 第 ' + m.deadStep + ' 步'
        : a.correct
          ? m.steps + ' 步'
          : m.message
      : [
          a.seconds != null && sec(a.seconds),
          a.parts &&
            Object.values(a.parts).filter(Boolean).length +
              ' / ' +
              Object.keys(a.parts).length +
              ' 项正确',
        ]
          .filter(Boolean)
          .join(' · '),
    passed: a.correct,
    result: m ? Number(m.score.toFixed(2)) + ' 分' : label(a.status),
  }
}

// Published Web Harness attempts correspond to the original MRBench input.
// Other variants share the global number, but each has its own answer key.
async function publishedAttempts(id: string): Promise<PublishedAttempt[]> {
  const folder = base + 'data/question-results/'
  const index = await load<{ questions: { id: string; current: number }[] }>(
    folder + 'catalog.json',
  )
  if (!index.questions.some((q) => q.id === id && q.current > 0)) return []
  const rows = await load<PublishedAttempt[]>(folder + 'questions/' + id + '.json')
  return rows.filter((r) => r.questionId === id && r.current && r.evaluation.source === 'verified')
}

export default function Records(props: Props) {
  return <RecordList key={props.b.id + '/' + props.paper.id} {...props} />
}

function RecordList({ b, lib, row, paper }: Props) {
  const { modelLabel } = useModelLabels()
  const [remote, setRemote] = useState<Entry[]>()
  const [error, fail] = useState(false)
  useEffect(() => {
    let active = true
    const requests: Promise<Entry[]>[] = b.runs
      .filter(
        (r) =>
          !r.example &&
          !r.reference &&
          !r.local &&
          (r.ids ?? b.suites.find((s) => s.id === r.suite)?.ids)?.includes(paper.id),
      )
      .map(async (r) => {
        const a = (await runData<ScoredRun>(b, r.id)).results[paper.id]
        return a
          ? [
              {
                key: 'run/' + r.id,
                name: r.name,
                date: r.date,
                ...answerEntry(b, row, r.id, a),
              },
            ]
          : []
      })
    if (b.scoring !== 'switchmaze' && paper.id === row.nativeId) {
      requests.push(
        publishedAttempts(row.id).then((attempts) =>
          attempts.map((attempt) => ({
            key: 'attempt/' + attempt.id,
            name: modelLabel({ model: attempt.modelId }),
            date: new Date(attempt.startedAt).toLocaleDateString('zh-CN'),
            detail: 'Web Harness · ' + sec(attempt.elapsedSeconds),
            result: attempt.evaluation.score + ' / ' + attempt.evaluation.maxScore + ' 分',
            passed: attempt.evaluation.passed,
            attempt,
          })),
        ),
      )
    }
    Promise.allSettled(requests).then((results) => {
      if (!active) return
      fail(results.some((r) => r.status === 'rejected'))
      setRemote(results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])))
    })
    return () => {
      active = false
    }
  }, [b, row, paper.id, modelLabel])

  const local = lib.records.flatMap<Entry>((r) => {
    if (r.benchmark !== b.id) return []
    const date = new Date(r.created).toLocaleString('zh-CN', {
      dateStyle: 'short',
      timeStyle: 'short',
    })
    if (r.kind === 'blackbox' && b.scoring === 'blackbox' && compatible(r, b.puzzleHashes)) {
      const trial = r.trials.find((t) => t.id === paper.id)
      if (!trial) return []
      const { grading, code } = trial
      const params = new URLSearchParams({ local: r.id, case: paper.id })
      return [
        {
          key: 'local/' + r.id,
          name: modelLabel(r),
          date,
          detail: [
            trial.log.length + ' 次查询',
            code && trial.paper && '程序复测 ' + code.passed + ' / ' + trial.paper.hidden.length,
          ]
            .filter(Boolean)
            .join(' · '),
          result: grading ? '答案 ' + grading.passed + ' / ' + grading.items.length : '未交卷',
          passed: !!grading && grading.passed === grading.items.length,
          href: benchUrl(b.id) + '?' + params,
        },
      ]
    }
    if (r.kind !== 'live' || !matchesDataset(r.experiment, b)) return []
    const a = r.scored.results[paper.id]
    return a
      ? [
          {
            key: 'local/' + r.id,
            name: modelLabel(r.experiment.config),
            date,
            ...answerEntry(b, row, r.id, a),
          },
        ]
      : []
  })

  return (
    <div className="fc-record-list">
      {[...local, ...(remote ?? [])].map((entry) => {
        const line = (
          <>
            <span>
              <strong>{entry.name}</strong>
              <small>
                {[entry.key.startsWith('local/') ? '本机' : '公开', entry.date, entry.detail]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </span>
            <b className={entry.passed ? 'fc-record-ok' : 'fc-record-miss'}>{entry.result}</b>
          </>
        )
        return entry.attempt ? (
          <details className="fc-record" key={entry.key}>
            <summary className="fc-record-line">
              {line}
              <ChevronDown size={16} />
            </summary>
            <pre>
              {entry.attempt.answer === undefined
                ? entry.attempt.status === 'zero'
                  ? '未提交答案'
                  : '未公开答案'
                : JSON.stringify(entry.attempt.answer, null, 2)}
            </pre>
          </details>
        ) : (
          <a className="fc-record fc-record-line" key={entry.key} href={entry.href}>
            {line}
            <ArrowUpRight size={16} />
          </a>
        )
      })}
      {!remote && <p role="status">正在读取公开记录…</p>}
      {error && <p role="alert">部分公开记录加载失败，请刷新重试。</p>}
      {!error && remote?.length === 0 && !local.length && (
        <div className="fc-record-empty">
          <History size={25} />
          <strong>这道题还没有测试记录</strong>
          <span>点击「测试本题」，完成后可在这里查看模型作答和评分。</span>
        </div>
      )}
    </div>
  )
}
