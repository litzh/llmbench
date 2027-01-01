import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ChevronRight, Trophy } from 'lucide-react'
import {
  base,
  benchUrl,
  categories,
  categoryIds,
  load,
  pct,
  protocolName,
  publishedResults,
  runResult,
  type Benchmark,
  type Category,
} from '../lib/data'
import {
  projectEntry,
  questionEntry,
  rankEntries,
  type QuestionScore,
  type PublishedAttempt,
} from '../lib/leaderboard'
import { projectCards } from '../lib/spatial'
import { useModelLabels } from '../lib/model'
import { questionLink } from '../lib/questionLinks'
import { Badge, Dialog, Intro } from './ui'
import './leaderboard.css'

function QuestionDetails({ score, close }: { score: QuestionScore; close: () => void }) {
  const [rows, show] = useState<PublishedAttempt[]>()
  const [error, fail] = useState('')
  const { modelLabel } = useModelLabels()
  useEffect(() => {
    let active = true
    load<PublishedAttempt[]>(base + 'data/question-results/questions/' + score.id + '.json')
      .then((rows) => {
        if (active)
          show(
            rows
              .filter(
                (r) =>
                  r.current && r.profileId === score.profile && r.evaluation.source === 'verified',
              )
              .reverse(),
          )
      })
      .catch(() => {
        if (active) fail('读取公开成绩失败，请刷新重试。')
      })
    return () => {
      active = false
    }
  }, [score])
  return (
    <Dialog title={score.id + ' · ' + score.title} close={close} kind="wide">
      <div className="board-details">
        <h3>
          {modelLabel(score)} · {pct(score.score)}
        </h3>
        <small>
          配置 {score.profile.slice(0, 12)} · {score.count} 次已复判作答
        </small>
        {error ? (
          <p role="alert">{error}</p>
        ) : !rows ? (
          <p>正在读取…</p>
        ) : (
          rows.map((row) => (
            <section className="panel" key={row.id}>
              <div className="row">
                <b>
                  {row.evaluation.score} / {row.evaluation.maxScore} 分
                </b>
                <small>
                  {row.usage.turns} 轮 · {row.usage.toolCalls} 次工具调用 ·{' '}
                  {row.elapsedSeconds.toFixed(1)} 秒
                </small>
                <small>{new Date(row.startedAt).toLocaleDateString('zh-CN')}</small>
              </div>
              {row.answer !== undefined && (
                <details>
                  <summary>查看公开答案</summary>
                  <pre>{JSON.stringify(row.answer, null, 2)}</pre>
                </details>
              )}
            </section>
          ))
        )}
        <a href={questionLink('all', [score.id])}>
          在题库中测试这道题 <ArrowRight size={15} />
        </a>
      </div>
    </Dialog>
  )
}

export default function Leaderboard({
  list,
  scores,
}: {
  list: Benchmark[]
  scores: QuestionScore[]
}) {
  const [category, choose] = useState<Category | ''>('')
  const [project, select] = useState('')
  const [detail, open] = useState<QuestionScore>()
  const { modelLabel } = useModelLabels()
  const results = useMemo(
    () => publishedResults(list).toSorted((a, b) => b.r.date.localeCompare(a.r.date)),
    [list],
  )
  const published = useMemo(
    () => [
      ...results.flatMap(({ b, r }) => projectEntry(b, r) ?? []),
      ...scores.map((q) => questionEntry(q, modelLabel(q))),
    ],
    [results, scores, modelLabel],
  )
  const relevant = (id: string, group: Category) =>
    (!project || project === id) && (!category || category === group)
  const { rows, standings } = useMemo(
    () => rankEntries(published.filter((e) => relevant(e.project, e.category))),
    [published, project, category],
  )
  const positions = new Map(standings.map((s) => [s.entry.run ?? s.entry.question, s]))
  const visible = results.filter(({ b }) => relevant(b.id, b.category))
  const questions = scores.filter((q) => relevant(q.project, 'formal'))
  const count = (group: Category | '') =>
    results.filter(({ b }) => !group || b.category === group).length +
    (group === 'fun' ? 0 : scores.length)
  const projects = projectCards(list).filter((b) => !category || b.category === category)
  const hasBasic = scores.some((q) => q.project === 'questions')
  const options = list.filter(
    (b) =>
      (!category || category === b.category) &&
      (projects.includes(b) || results.some((x) => x.b.id === b.id)),
  )
  const group = category ? categories[category].title : '总榜'
  const heading = project ? (options.find((b) => b.id === project)?.title ?? '基础题') : group
  return (
    <>
      <Intro
        title="榜单"
        desc="查看已收录的模型成绩与作品。个人试验、模拟数据和参考实现不参与排名。"
      />
      <div className="row filter board-filters">
        <div className="filters" role="group" aria-label="按评测分类筛选">
          {(['', ...categoryIds] as const).map((id) => (
            <button
              key={id}
              aria-pressed={id === category}
              className={id === category ? 'active' : ''}
              onClick={() => {
                choose(id)
                select('')
              }}
            >
              {id ? categories[id].title : '总榜'} <span>{count(id)}</span>
            </button>
          ))}
        </div>
        <select
          aria-label="按评测项目筛选"
          value={project}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">全部项目</option>
          {options.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
          {hasBasic && category !== 'fun' && <option value="questions">基础题</option>}
        </select>
      </div>
      <section className="panel board">
        <div className="row board-head">
          <Trophy size={19} />
          <h2>{heading}</h2>
          <small className="push">{rows.length} 个参评模型或配置</small>
        </div>
        {rows.length ? (
          <table>
            <thead>
              <tr>
                <th>名次</th>
                <th>模型 / 配置</th>
                <th>参评项目</th>
                <th>可比项</th>
                <th>第一名</th>
                <th>对比分</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ entry, rank, projects, tracks, wins, score }) => (
                <tr key={entry.participant}>
                  <th>{rank}</th>
                  <td>
                    <strong>{entry.name}</strong>
                    {entry.question && (
                      <small className="sub">配置 {entry.question.profile.slice(0, 8)}</small>
                    )}
                  </td>
                  <td>{projects}</td>
                  <td>{tracks}</td>
                  <td>{wins}</td>
                  <td>
                    <b>{score.toFixed(1)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="board-zero">
            <h3>{visible.length || questions.length ? '暂无可横向比较的成绩' : '尚无公开成绩'}</h3>
            <p>
              {visible.length || questions.length
                ? '同题或同一测试范围有两份不同模型或配置的成绩后，即可计算对比分。'
                : '已收录的成绩将在这里显示。你可以先选择评测，或在「我的试验」对比本地记录。'}
            </p>
            <a className="bench-action" href={base}>
              选择评测 <ArrowRight size={15} />
            </a>
          </div>
        )}
        <details className="board-rules">
          <summary>排名怎么算</summary>
          <p>
            题库按同一道题比较，同一模型配置取当前版本全部复判成绩的平均得分率。专项按同项目、题组、协议和限时比较，同一模型和思考档位取最好成绩。作品仅展示。
          </p>
          <p>
            每项按项目指标排序，胜过一名对手得 1 分，并列得 0.5
            分，除以对手数后换算为百分制。先在各项目内平均，再对已参与的项目等权平均。缺席或没有对手的项目不计入。分数保留一位小数，同分并列。
          </p>
        </details>
      </section>
      {visible.length + questions.length > 0 ? (
        <>
          <div className="row section">
            <h2>单项成绩与作品</h2>
          </div>
          <div className="panel">
            {questions
              .toSorted((a, b) => a.id.localeCompare(b.id) || b.score - a.score)
              .map((q) => {
                const s = positions.get(q)
                return (
                  <button
                    key={q.id + q.profile}
                    className="modelrow board-question"
                    onClick={() => open(q)}
                  >
                    <Badge name={modelLabel(q)} />
                    <div>
                      <b>{modelLabel(q)}</b>
                      <small className="sub">
                        {q.id} · {q.title} · 配置 {q.profile.slice(0, 8)} · {q.count} 次
                      </small>
                    </div>
                    <span>{s && s.size > 1 ? '第 ' + s.rank + ' 名' : '题库'}</span>
                    <b>{pct(q.score)}</b>
                    <ChevronRight />
                  </button>
                )
              })}
            {visible.map(({ b, r }) => {
              const s = positions.get(r)
              const suite = b.suites.find((x) => x.id === r.suite)
              return (
                <a
                  key={b.id + '/' + r.id}
                  className="modelrow"
                  href={benchUrl(b.id) + '?run=' + encodeURIComponent(r.id)}
                >
                  <Badge name={r.name} />
                  <div>
                    <b>{r.name}</b>
                    {r.tool && <small className="sub">{r.tool}</small>}
                    <small className="sub">
                      {[b.title, suite?.title, r.date].filter(Boolean).join(' · ')}
                    </small>
                  </div>
                  <span>
                    <span className="pill">{protocolName[r.protocol]}</span>
                    {s && s.size > 1 && ' 第 ' + s.rank + ' 名'}
                  </span>
                  <b>{runResult(r, true, b)}</b>
                  <ChevronRight />
                </a>
              )
            })}
          </div>
        </>
      ) : (
        <>
          <div className="row section">
            <h2>评测项目</h2>
          </div>
          <div className="panel board-projects">
            {projects
              .filter((b) => !project || b.id === project)
              .map((b) => (
                <a key={b.id} href={benchUrl(b.id === 'mrbench-structures' ? 'mrbench' : b.id)}>
                  <b>{b.title}</b>
                  <small>{b.topic}</small>
                  <span className="push">{b.scoring === 'manual' ? '查看作品' : '查看评测'}</span>
                  <ChevronRight size={16} />
                </a>
              ))}
          </div>
        </>
      )}
      {detail && <QuestionDetails score={detail} close={() => open(undefined)} />}
    </>
  )
}
