import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ChevronRight, Trophy } from 'lucide-react'
import {
  base,
  benchUrl,
  load,
  pct,
  protocolName,
  publishedResults,
  runResult,
  type Benchmark,
} from '../lib/data'
import {
  projectEntry,
  questionEntry,
  rankEntries,
  type QuestionScore,
  type PublishedAttempt,
} from '../lib/leaderboard'
import {
  formalProjects,
  formalProjectUrl,
  isFormalProject,
  type FormalProject,
} from '../lib/formal'
import { useModelLabels } from '../lib/model'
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
        <a href={formalProjectUrl(score.project) + '?case=' + encodeURIComponent(score.id)}>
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
  const [project, select] = useState<FormalProject | ''>('')
  const [detail, open] = useState<QuestionScore>()
  const { modelLabel } = useModelLabels()
  useEffect(() => {
    const initial = new URLSearchParams(location.search).get('project')
    if (isFormalProject(initial)) select(initial)
  }, [])
  function switchProject(id: FormalProject | '') {
    select(id)
    const url = new URL(location.href)
    if (id) url.searchParams.set('project', id)
    else url.searchParams.delete('project')
    history.replaceState(history.state, '', url)
  }
  const entries = useMemo(
    () => [
      ...publishedResults(list).flatMap(({ b, r }) => projectEntry(b, r) ?? []),
      ...scores.map((q) => questionEntry(q, modelLabel(q))),
    ],
    [list, scores, modelLabel],
  )
  const { rows, standings } = useMemo(
    () => rankEntries(entries.filter((e) => !project || e.project === project)),
    [entries, project],
  )
  // Show exactly the submissions retained by the ranking, including single
  // participants that have no opponent yet. Duplicate trials stay in reports.
  const benchmarks = new Map(list.map((b) => [b.id, b]))
  const visible = standings
    .flatMap(({ entry, size, rank }) => {
      const b = benchmarks.get(entry.project)
      return b && entry.run ? [{ b, r: entry.run, size, rank }] : []
    })
    .sort((a, b) => b.r.date.localeCompare(a.r.date))
  const questions = standings
    .flatMap(({ entry, size, rank }) => (entry.question ? [{ q: entry.question, size, rank }] : []))
    .sort((a, b) => a.q.id.localeCompare(b.q.id) || b.q.score - a.q.score)
  const current = formalProjects.find((p) => p.id === project)
  const covered = formalProjects.filter((p) =>
    standings.some((s) => s.size > 1 && s.entry.project === p.id),
  )
  const heading = current?.name ?? '综合榜'
  return (
    <>
      <Intro
        title="排行榜"
        desc="只统计三项正式测试的公开成绩。综合榜按有可比成绩的项目等权计分。"
      />
      <div className="row filter board-filters">
        <div className="filters" role="group" aria-label="按正式测试筛选">
          {[{ id: '', name: '综合榜' } as const, ...formalProjects].map(({ id, name }) => (
            <button
              key={id}
              aria-pressed={id === project}
              className={id === project ? 'active' : ''}
              onClick={() => switchProject(id)}
            >
              {name}
            </button>
          ))}
        </div>
        {current && rows.length > 0 && (
          <a className="push board-link" href={formalProjectUrl(current.id)}>
            进入题库 <ArrowRight size={15} />
          </a>
        )}
      </div>
      <section className="panel board">
        <div className="row board-head">
          <Trophy size={19} />
          <h2>{heading}</h2>
          <small className="push">
            {!current && covered.length === 1 && '当前仅 ' + covered[0].name + ' 有可比成绩 · '}
            {rows.length} 个参评配置
          </small>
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
            <h3>{standings.length ? '暂无可横向比较的成绩' : '尚无公开成绩'}</h3>
            <p>
              {standings.length
                ? '同题或同一测试范围有两份不同模型或配置的成绩后，即可计算对比分。'
                : current
                  ? current.name + ' 暂无公开成绩。可以先在题库中单独测试一道题。'
                  : '三个项目均未收录公开成绩。个人试验保存在当前浏览器，供你自行对比。'}
            </p>
            <a className="bench-action" href={current ? formalProjectUrl(current.id) : base}>
              {current ? '查看 ' + current.name + ' 题库' : '查看正式测试'} <ArrowRight size={15} />
            </a>
          </div>
        )}
        <details className="board-rules">
          <summary>排名怎么算</summary>
          <p>
            单题按全局题号比较，同一配置取当前版本所有复判结果的平均得分率。整组测试要求项目、题组、协议和限时相同，同一模型和思考档位取最好成绩。Switch
            Maze 先比均分，再比通过率。
          </p>
          <p>
            每项按项目指标排序，胜过一名对手得 1 分，并列得 0.5
            分，除以对手数后换算为百分制。先在各项目内平均，再对已参与的项目等权平均。缺席或没有对手的项目不计入。分数保留一位小数，同分并列。
          </p>
        </details>
      </section>
      {standings.length > 0 && (
        <>
          <div className="row section">
            <h2>公开成绩</h2>
            <small className="push">{standings.length} 条</small>
          </div>
          <div className="panel board-records">
            {questions.map(({ q, rank, size }) => (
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
                <span>{size > 1 ? '第 ' + rank + ' 名' : '题库'}</span>
                <b>{pct(q.score)}</b>
                <ChevronRight />
              </button>
            ))}
            {visible.map(({ b, r, rank, size }) => {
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
                    {size > 1 && ' 第 ' + rank + ' 名'}
                  </span>
                  <b>
                    {r.maze ? (
                      <>
                        {r.maze.average.toFixed(2)} 分
                        <small className="sub">
                          通过 {r.maze.passed}/{r.maze.total}
                        </small>
                      </>
                    ) : (
                      runResult(r, true, b)
                    )}
                  </b>
                  <ChevronRight />
                </a>
              )
            })}
          </div>
        </>
      )}
      {detail && <QuestionDetails score={detail} close={() => open(undefined)} />}
    </>
  )
}
