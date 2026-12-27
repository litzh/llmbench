import { useEffect, useMemo, useState } from 'react'
import { AudioLines, SlidersHorizontal, Trophy } from 'lucide-react'
import { assets, runData, type Benchmark } from '../../lib/data'
import type { StrudelEarData, StrudelRunDetail } from '@llmbench/publishing/strudel-ear'
import { Replay, ScoreBars, Sounds, Studio, type StudioDraft } from 'strudel-ear/ui'
import 'strudel-ear/ui/style.css'
import LocalGuide from '../LocalGuide'
import { BenchmarkCrumb, Intro } from '../ui'
import { checkedRunDetail, strudelBoards } from './boards'
import './strudel-ear.css'

export default function StrudelEar({ b, info }: { b: Benchmark; info: StrudelEarData }) {
  const boards = useMemo(() => strudelBoards(b), [b])
  const publishedCount = boards.reduce((count, board) => count + board.rows.length, 0)
  const [tab, setTab] = useState<'studio' | 'runs' | 'sounds'>(publishedCount ? 'runs' : 'studio')
  const [drafts] = useState(() => new Map<string, StudioDraft>())
  const [trackId, setTrackId] = useState(info.tracks[0].id)
  const track = info.tracks.find((t) => t.id === trackId) ?? info.tracks[0]

  // Published run inspection state
  const [selectedRunId, setSelectedRunId] = useState('')
  const board = boards.find((group) => group.rows.some((r) => r.id === selectedRunId)) ?? boards[0]
  const activeRun = board?.rows.find((r) => r.id === selectedRunId) ?? board?.rows[0]
  const [loaded, setLoaded] = useState<{ id: string; detail?: StrudelRunDetail }>()
  const runDetail = loaded?.id === activeRun?.id ? loaded?.detail : undefined

  function selectRun(id: string) {
    setSelectedRunId(id)
    const url = new URL(location.href)
    url.searchParams.set('run', id)
    history.replaceState(history.state, '', url)
  }

  useEffect(() => {
    setSelectedRunId(new URLSearchParams(location.search).get('run') ?? '')
  }, [])

  useEffect(() => {
    if (!activeRun) return
    let alive = true
    const id = activeRun.id
    runData<StrudelRunDetail>(b, id)
      .then((data) => {
        if (alive) setLoaded({ id, detail: checkedRunDetail(activeRun, data) })
      })
      .catch(() => {
        if (alive) setLoaded({ id })
      })
    return () => {
      alive = false
    }
  }, [b, activeRun])

  return (
    <div className="se-page">
      <BenchmarkCrumb b={b} />
      <Intro
        title={b.title}
        desc={`${b.topic} · ${b.dataset} · 1 首公开示范曲 + ${b.count} 首正式曲目 · 离线 Strudel 引擎 · 4 维声学自动评分`}
      >
        <div className="se-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={tab === 'studio'}
            className={tab === 'studio' ? 'primary' : ''}
            onClick={() => setTab('studio')}
          >
            <AudioLines />
            曲库与试玩
          </button>
          <button
            role="tab"
            aria-selected={tab === 'runs'}
            className={tab === 'runs' ? 'primary' : ''}
            onClick={() => setTab('runs')}
          >
            <Trophy />
            模型榜单 ({publishedCount})
          </button>
          <button
            role="tab"
            aria-selected={tab === 'sounds'}
            className={tab === 'sounds' ? 'primary' : ''}
            onClick={() => setTab('sounds')}
          >
            <SlidersHorizontal />
            音色库与规则
          </button>
        </div>
      </Intro>

      <LocalGuide project="strudel-ear" compact />

      {tab === 'studio' && (
        <div className="se-layout">
          <aside className="panel se-sidebar">
            <div className="se-side-head">
              <strong>曲目列表</strong>
              <small>{info.tracks.length} 首</small>
            </div>
            <div className="se-track-list">
              {info.tracks.map((t) => (
                <button
                  key={t.id}
                  className={t.id === track.id ? 'active' : ''}
                  onClick={() => setTrackId(t.id)}
                >
                  <div>
                    <b>{t.title}</b>
                    <small>
                      {t.demo ? '公开示范' : `Lv.${t.level}`} · {t.bpm} BPM · 限 {t.renderLimit} 次
                    </small>
                  </div>
                </button>
              ))}
            </div>
          </aside>

          <Studio
            drafts={drafts}
            mode="practice"
            track={{ ...track, audio: assets(b, track.audioFile) }}
          />
        </div>
      )}

      {tab === 'runs' && (
        <section className="panel se-runs">
          {!board ? (
            <div className="se-empty">
              <Trophy />
              <h3>暂无已收录的模型成绩</h3>
              <p>
                启动本地控制台（<code>npm run bench:serve</code>）并新建「听音复现 · Strudel
                Ear」会话。冻结所选曲目的提交后，点击「开始评分」，完成评分后即可收录。每组曲目单独排名。
              </p>
            </div>
          ) : (
            <>
              <div className="se-board-header">
                <label>
                  考核曲目
                  <select
                    value={board.id}
                    onChange={(e) => {
                      const next = boards.find((group) => group.id === e.target.value)
                      if (next) selectRun(next.rows[0].id)
                    }}
                  >
                    {boards.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.title}（{group.rows.length} 项）
                      </option>
                    ))}
                  </select>
                </label>
                <small className="se-muted">
                  只比较考核曲目相同的成绩。总分为所选 {board.ids.length} 首曲目的平均分。
                </small>
              </div>
              <div className="se-table-wrap">
                <table className="se-table" aria-label={board.title + '成绩榜'}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>模型</th>
                      <th>总分</th>
                      <th>音高</th>
                      <th>节奏</th>
                      <th>音色</th>
                      <th>平衡</th>
                      <th>渲染次数</th>
                      <th>平均字符</th>
                      <th>日期</th>
                    </tr>
                  </thead>
                  <tbody>
                    {board.rows.map((r, idx) => (
                      <tr
                        key={r.id}
                        className={r.id === activeRun.id ? 'active' : ''}
                        onClick={() => selectRun(r.id)}
                      >
                        <td>{idx + 1}</td>
                        <td>
                          <button
                            className="se-run-link"
                            aria-pressed={r.id === activeRun.id}
                            onClick={(event) => {
                              event.stopPropagation()
                              selectRun(r.id)
                            }}
                          >
                            {r.name}
                          </button>
                          {r.tool && <small className="sub">{r.tool}</small>}
                        </td>
                        <td>
                          <b>{r.strudelEar.total.toFixed(1)}</b>
                        </td>
                        <td>{r.strudelEar.pitch.toFixed(1)}</td>
                        <td>{r.strudelEar.rhythm.toFixed(1)}</td>
                        <td>{r.strudelEar.timbre.toFixed(1)}</td>
                        <td>{r.strudelEar.balance.toFixed(1)}</td>
                        <td>{r.strudelEar.totalRenders}</td>
                        <td>{r.strudelEar.avgChars}</td>
                        <td>{r.date}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {loaded?.id !== activeRun.id ? (
                <p className="se-muted">正在加载逐曲对比详情…</p>
              ) : (
                !runDetail && <p role="alert">无法读取或核对逐曲成绩，请刷新页面重试。</p>
              )}
              {runDetail && (
                <div className="se-run-tracks">
                  <h3>{activeRun.name} · 逐曲 A/B 对比试听与代码</h3>
                  {runDetail.tracks.map((tr) => {
                    const refTrack = info.tracks.find((t) => t.id === tr.id)
                    return (
                      <article key={tr.id} className="se-run-card">
                        <div className="se-run-card-head">
                          <b>
                            {tr.id} · {tr.title}
                          </b>
                          <div className="se-pills">
                            <span className="pill teal">总分 {tr.score.total.toFixed(1)}</span>
                            <span className="pill">字符 {tr.effectiveChars}</span>
                            <span className="pill">渲染 {tr.rendersUsed} 次</span>
                          </div>
                        </div>
                        {refTrack && tr.audioFile ? (
                          <Replay
                            key={activeRun.id + '/' + tr.id}
                            record={{
                              track: { ...refTrack, audio: assets(b, refTrack.audioFile) },
                              versions:
                                tr.versions?.map((v) => ({
                                  code: v.code,
                                  audio: assets(b, v.audioFile),
                                })) ?? [],
                              final: {
                                code: tr.code,
                                audio: assets(b, tr.audioFile),
                                score: tr.score,
                              },
                            }}
                          />
                        ) : (
                          <>
                            <ScoreBars score={tr.score} />
                            <pre>{tr.code}</pre>
                          </>
                        )}
                      </article>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'sounds' && (
        <div className="se-sounds-layout">
          <section className="panel se-sounds-panel">
            <h3>内置离线音色库（{info.sounds.length} 种，点击即试听）</h3>
            <Sounds />
          </section>

          <section className="panel se-method">
            {b.method
              .split('\n\n')
              .map((block, i) =>
                block.startsWith('## ') ? (
                  <h3 key={i}>{block.slice(3)}</h3>
                ) : (
                  <p key={i}>{block}</p>
                ),
              )}
          </section>
        </div>
      )}
    </div>
  )
}
