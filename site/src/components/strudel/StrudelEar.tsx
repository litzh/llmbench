import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines,
  Download,
  FileText,
  LoaderCircle,
  Music,
  Play,
  SlidersHorizontal,
  Trophy,
  Volume2,
} from 'lucide-react'
import { assets, runData, type Benchmark } from '../../lib/data'
import type {
  StrudelEarData,
  StrudelRunDetail,
  StrudelTrackInfo,
} from '../../../../packages/cli/strudel-ear.ts'
import { codeMetrics, validateStrudelCode } from '../../../../packages/engine/strudel/dsl.ts'
import {
  parseWav,
  scoreAudio,
  waveformPeaks,
  type AcousticScore,
} from '../../../../packages/engine/strudel/score.ts'
import LocalGuide from '../LocalGuide'
import { BenchmarkCrumb, Intro } from '../ui'
import { checkedRunDetail, strudelBoards } from './boards'
import './strudel-ear.css'

function Waveform({ peaks, accent = false }: { peaks: number[]; accent?: boolean }) {
  return (
    <div className={'se-wave' + (accent ? ' accent' : '')} aria-hidden="true">
      {peaks.map((v, i) => (
        <span key={i} style={{ height: Math.max(8, Math.round(v * 100)) + '%' }} />
      ))}
    </div>
  )
}

function ScoreBars({ score }: { score: AcousticScore }) {
  const rows = [
    ['总分', score.total, true],
    ['和声与旋律 (30%)', score.pitch, false],
    ['节奏与拍点 (25%)', score.rhythm, false],
    ['音色与调制 (30%)', score.timbre, false],
    ['平衡与声场 (15%)', score.balance, false],
  ] as const
  return (
    <div className="se-scores">
      {rows.map(([label, val, main]) => (
        <div key={label} className={'se-score-row' + (main ? ' main' : '')}>
          <span>{label}</span>
          <div className="se-bar">
            <i style={{ width: Math.min(100, Math.max(0, val)) + '%' }} />
          </div>
          <b>{val.toFixed(1)}</b>
        </div>
      ))}
    </div>
  )
}

export default function StrudelEar({ b, info }: { b: Benchmark; info: StrudelEarData }) {
  const boards = useMemo(() => strudelBoards(b), [b])
  const publishedCount = boards.reduce((count, board) => count + board.rows.length, 0)
  const [tab, setTab] = useState<'studio' | 'runs' | 'sounds'>(publishedCount ? 'runs' : 'studio')
  const [trackId, setTrackId] = useState(info.tracks[0].id)
  const track: StrudelTrackInfo = info.tracks.find((t) => t.id === trackId) ?? info.tracks[0]

  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      info.tracks.map((t) => [
        t.id,
        t.referenceCode ??
          `setcpm(${t.bpm}/4)\nstack(\n  s("bd ~ bd ~, ~ sd ~ sd, hh*8").gain(0.55),\n  note("c2 c2 g1 a1").s("bass").gain(0.42)\n)`,
      ]),
    ),
  )
  const code = drafts[track.id] ?? ''
  const metrics = useMemo(() => codeMetrics(code), [code])

  const [rendering, setRendering] = useState(false)
  const [renderError, setRenderError] = useState('')
  const [mine, setMine] = useState<
    Record<string, { url: string; peaks: number[]; score: AcousticScore; ms: number }>
  >({})
  const [abMode, setAbMode] = useState<'target' | 'mine'>('target')
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const createdUrls = useRef<string[]>([])

  // Sound preview state
  const [previewingSound, setPreviewingSound] = useState('')
  const [soundPreviewUrl, setSoundPreviewUrl] = useState<Record<string, string>>({})
  const soundAudioRef = useRef<HTMLAudioElement | null>(null)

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
    return () => {
      for (const u of createdUrls.current) URL.revokeObjectURL(u)
    }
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

  const myResult = mine[track.id]
  const targetUrl = assets(b, track.audioFile)
  const activeUrl = abMode === 'mine' && myResult ? myResult.url : targetUrl

  function switchAb(next: 'target' | 'mine') {
    const el = audioRef.current
    const wasPlaying = el && !el.paused
    const pos = el?.currentTime ?? 0
    setAbMode(next)
    setTimeout(() => {
      const a = audioRef.current
      if (!a) return
      try {
        a.currentTime = Math.min(pos, a.duration || pos)
      } catch {}
      if (wasPlaying) void a.play().catch(() => {})
    }, 30)
  }

  async function renderAndScore() {
    setRenderError('')
    try {
      validateStrudelCode(code, { maxChars: track.maxChars, maxLines: track.maxLines })
    } catch (e) {
      setRenderError((e as Error).message)
      return
    }
    setRendering(true)
    try {
      const [engine, refBuf] = await Promise.all([
        import('../../../../packages/engine/strudel/browser-engine.ts'),
        fetch(targetUrl).then((r) => {
          if (!r.ok) throw new Error('读取参考音频失败')
          return r.arrayBuffer()
        }),
      ])
      const rendered = await engine.renderStrudelOffline({
        code,
        durationSec: track.durationSec,
        cps: track.cps,
        sampleRate: info.sampleRate,
      })
      const sc = scoreAudio(new Uint8Array(refBuf), rendered.wav)
      const peaks = waveformPeaks(parseWav(rendered.wav), 96)
      const blob = new Blob([rendered.wav.slice().buffer], { type: 'audio/wav' })
      const url = URL.createObjectURL(blob)
      createdUrls.current.push(url)
      setMine((prev) => ({ ...prev, [track.id]: { url, peaks, score: sc, ms: rendered.ms } }))
      setAbMode('mine')
    } catch (e) {
      setRenderError((e as Error).message || '浏览器渲染失败')
    } finally {
      setRendering(false)
    }
  }

  async function playSoundSample(soundId: string, previewCode: string) {
    if (soundPreviewUrl[soundId]) {
      const a = soundAudioRef.current
      if (a) {
        a.src = soundPreviewUrl[soundId]
        void a.play().catch(() => {})
      }
      return
    }
    setPreviewingSound(soundId)
    try {
      const engine = await import('../../../../packages/engine/strudel/browser-engine.ts')
      const res = await engine.renderStrudelOffline({
        code: previewCode,
        durationSec: 1.5,
        cps: 0.5,
        sampleRate: info.sampleRate,
      })
      const url = URL.createObjectURL(new Blob([res.wav.slice().buffer], { type: 'audio/wav' }))
      createdUrls.current.push(url)
      setSoundPreviewUrl((prev) => ({ ...prev, [soundId]: url }))
      const a = soundAudioRef.current
      if (a) {
        a.src = url
        void a.play().catch(() => {})
      }
    } finally {
      setPreviewingSound('')
    }
  }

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
                  onClick={() => {
                    setTrackId(t.id)
                    setAbMode('target')
                    setRenderError('')
                  }}
                >
                  <div>
                    <b>{t.title}</b>
                    <small>
                      {t.demo ? '公开示范' : `Lv.${t.level}`} · {t.bpm} BPM · 限 {t.renderLimit} 次
                    </small>
                  </div>
                  {mine[t.id] && <span className="pill teal">{mine[t.id].score.total}</span>}
                </button>
              ))}
            </div>
          </aside>

          <section className="panel se-main">
            <div className="se-track-head">
              <div>
                <h2>{track.title}</h2>
                <p>{track.description}</p>
              </div>
              <div className="se-pills">
                <span className="pill">{track.demo ? '示范曲' : `难度 Lv.${track.level}`}</span>
                <span className="pill">{track.bpm} BPM</span>
                <span className="pill">{track.durationSec}s</span>
                <span className="pill">限 {track.renderLimit} 次渲染</span>
                <span className="pill">≤ {track.maxChars} 字符</span>
              </div>
            </div>

            <div className="se-focus">
              <b>考察重点：</b>
              {track.focus}
            </div>

            <div className="se-player-box">
              <div className="se-ab-bar">
                <div className="se-ab-toggle">
                  <button
                    className={abMode === 'target' ? 'active' : ''}
                    onClick={() => switchAb('target')}
                  >
                    <Volume2 /> A · 目标原曲
                  </button>
                  <button
                    className={abMode === 'mine' ? 'active' : ''}
                    disabled={!myResult}
                    onClick={() => switchAb('mine')}
                  >
                    <Music /> B · 我的渲染 {myResult ? `(${myResult.score.total} 分)` : ''}
                  </button>
                </div>
                <a className="se-download" href={targetUrl} download={`${track.id}.wav`}>
                  <Download /> 下载目标 WAV
                </a>
              </div>

              <Waveform
                peaks={abMode === 'mine' && myResult ? myResult.peaks : track.peaks}
                accent={abMode === 'mine' && !!myResult}
              />
              <audio ref={audioRef} controls src={activeUrl} className="se-audio" />
            </div>

            {track.referenceCode && (
              <details className="se-ref-code" open>
                <summary>
                  <FileText /> 示范曲参考 Strudel 代码
                </summary>
                <pre>{track.referenceCode}</pre>
              </details>
            )}

            <div className="se-editor">
              <div className="se-editor-head">
                <strong>浏览器离线 Strudel 试写与实时打分</strong>
                <small
                  className={
                    metrics.effectiveChars > track.maxChars || metrics.lines > track.maxLines
                      ? 'se-over'
                      : ''
                  }
                >
                  有效字符 {metrics.effectiveChars}/{track.maxChars} · 行数 {metrics.lines}/
                  {track.maxLines}
                </small>
              </div>
              <textarea
                rows={7}
                spellCheck={false}
                value={code}
                aria-label="Strudel 代码编辑器"
                onChange={(e) => setDrafts((prev) => ({ ...prev, [track.id]: e.target.value }))}
              />
              <div className="se-editor-actions">
                <button
                  className="primary"
                  disabled={rendering || !!previewingSound}
                  onClick={() => void renderAndScore()}
                >
                  {rendering ? <LoaderCircle className="se-spin" /> : <Play />}
                  {rendering ? '正在离线渲染与打分…' : '离线渲染并计算 4 维得分'}
                </button>
                {myResult && (
                  <small>
                    渲染耗时 {myResult.ms} ms · 对齐偏移 {myResult.score.lagMs} ms
                  </small>
                )}
              </div>
              {renderError && (
                <p className="se-error" role="alert">
                  {renderError}
                </p>
              )}
              {myResult && <ScoreBars score={myResult.score} />}
            </div>
          </section>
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
                        <ScoreBars score={tr.score} />
                        <div className="se-ab-players">
                          {refTrack && (
                            <div>
                              <small>A · 目标原曲</small>
                              <audio
                                controls
                                src={assets(b, refTrack.audioFile)}
                                className="se-audio"
                              />
                            </div>
                          )}
                          {tr.audioFile && (
                            <div>
                              <small>B · 模型复现</small>
                              <audio controls src={assets(b, tr.audioFile)} className="se-audio" />
                            </div>
                          )}
                        </div>
                        <details className="se-ref-code">
                          <summary>查看模型提交的 Strudel 代码</summary>
                          <pre>{tr.code}</pre>
                        </details>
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
            <audio ref={soundAudioRef} className="se-hidden-audio" />
            <div className="se-sound-grid">
              {info.sounds.map((s) => (
                <div key={s.id} className="se-sound-card">
                  <div className="se-sound-head">
                    <div>
                      <code>{s.id}</code>
                      <b>{s.label}</b>
                    </div>
                    <button
                      disabled={rendering || !!previewingSound}
                      onClick={() => void playSoundSample(s.id, s.previewCode)}
                    >
                      {previewingSound === s.id ? <LoaderCircle className="se-spin" /> : <Play />}
                      试听
                    </button>
                  </div>
                  <p>{s.description}</p>
                  <code className="se-sound-code">{s.previewCode}</code>
                </div>
              ))}
            </div>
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
