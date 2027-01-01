import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  CirclePlay,
  LoaderCircle,
  Pause,
  Play,
  Spade,
} from 'lucide-react'
import {
  PokerChallenge,
  challenges,
  scoreChallenge,
  type Challenge,
  type PlayLimit,
} from '@llmbench/poker/challenge'
import { BenchmarkCrumb, Intro, Method, Tabs } from '../ui'
import { benchUrl, base, type Benchmark } from '../../lib/data'
import type { Library } from '../../lib/local'
import type { ChallengeRecord } from '../../lib/pokerChallenge'
import { useModelTestLink } from '../ModelTest'
import ChallengeConnection, { type PokerConnection } from './ChallengeConnection'
import PlayerTable from './PlayerTable'
import AttemptHistory, { Rankings } from './AttemptHistory'
import { preparePlay, runPlay, type PlayView } from './play'
import './challenge.css'

const number = (c: Challenge) => String(c.number).padStart(2, '0')
const tabs = { history: '挑战记录', ranks: '通关排名', rules: '测试说明' }

export default function ChallengePage({ b, lib }: { b: Benchmark; lib: Library }) {
  const [challenge, setChallenge] = useState(challenges[0])
  const [ready, setReady] = useState(false)
  const [selected, select] = useState('')
  const [tab, setTab] = useState('history')
  const [dialog, setup] = useState<{ resume?: ChallengeRecord }>()
  const [session, setSession] = useState<PlayView>()
  const [demo, setDemo] = useState(false)
  const [running, setRunning] = useState(false)
  const [message, notify] = useState('')
  const [error, fail] = useState('')
  const active = useRef<AbortController | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const records = lib.records.filter(
    (r): r is ChallengeRecord => r.kind === 'poker-challenge' && r.hash === b.hash,
  )
  const rows = records
    .filter((r) => r.progress.challenge === challenge.id)
    .sort((a, b) => (b.updated ?? b.created) - (a.updated ?? a.created))
  const record = rows.find((r) => r.id === selected) ?? rows[0]
  const solved = new Set(
    records.filter((r) => scoreChallenge(r.progress).passed).map((r) => r.progress.challenge),
  )
  useEffect(() => {
    const query = new URLSearchParams(location.search)
    const id = query.get('case')
    const c = challenges.find(
      (c) =>
        c.id === id ||
        number(c) === id ||
        String(c.number) === id ||
        c.id.slice(2, -2).replaceAll('_', '-') === id,
    )
    if (c) setChallenge(c)
    select(query.get('local') ?? '')
    setReady(true)
    return () => active.current?.abort()
  }, [])
  useEffect(() => {
    const container = list.current
    const selected = container?.querySelector('[aria-pressed="true"]')
    if (!container || !selected) return
    const area = container.getBoundingClientRect()
    const row = selected.getBoundingClientRect()
    if (row.top < area.top || row.bottom > area.bottom)
      container.scrollTop += row.top - area.top - (area.height - row.height) / 2
  }, [challenge])
  useModelTestLink(ready && !running && !lib.error, () => setup({}))

  function show(c: Challenge, key = '') {
    setChallenge(c)
    select(key)
    setSession(undefined)
    setDemo(false)
    notify('')
    fail('')
    setTab('history')
    const url = new URL(location.href)
    url.searchParams.set('case', c.id)
    if (key) url.searchParams.set('local', key)
    else url.searchParams.delete('local')
    history.replaceState(null, '', url)
  }
  async function launch(conn?: PokerConnection, limit: PlayLimit = 120, preparing?: AbortSignal) {
    if (active.current) return
    const prepared = conn
      ? await preparePlay(lib, b.hash, challenge, conn, dialog?.resume)
      : undefined
    if (preparing?.aborted || active.current) return
    const game = prepared?.game ?? new PokerChallenge(challenge.id)
    const control = new AbortController()
    active.current = control
    setup(undefined)
    show(challenge, prepared?.base.id)
    setSession({
      progress: structuredClone(game.progress),
      turns: prepared?.base.turns ?? 0,
      input: prepared?.base.input ?? 0,
      output: prepared?.base.output ?? 0,
      model: conn?.options.model,
    })
    setDemo(!conn)
    setRunning(true)
    try {
      const result = await runPlay(
        game,
        control.signal,
        setSession,
        conn && prepared ? { ...prepared, lib, conn, limit } : undefined,
      )
      if (!conn) notify('离线演示已结束。随机局和同种子练习局分别计次，演示不进入本机排名。')
      else if (result.passed) notify('已通关，最终成绩为 ' + result.count + ' 次。')
      else
        notify(
          (control.signal.aborted ? '已暂停。' : '已达到本次请求上限。') +
            '进度已保存，可继续挑战。',
        )
    } catch (e) {
      fail(e instanceof Error ? e.message : '运行中断，请检查连接和存储空间。')
    } finally {
      active.current = null
      setRunning(false)
    }
  }

  const view = demo || running ? session : (record ?? session)
  const last = view?.progress.attempts.at(-1)
  return (
    <>
      <BenchmarkCrumb b={b} />
      <Intro
        title={b.title}
        desc="模型亲自出牌、购物和复盘。每项挑战独立排名，通关用的总次数越少越好。"
      >
        <a className="pc-link" href={benchUrl('poker-rogue')}>
          求解器测试 <ArrowRight />
        </a>
      </Intro>
      <div className="pc-board" inert={!ready}>
        <aside className="panel pc-list">
          <div className="row">
            <h3>选择挑战</h3>
            <small>
              {solved.size} / {challenges.length} 已通关
            </small>
          </div>
          <div className="pc-items" ref={list}>
            {challenges.map((c) => (
              <button
                key={c.id}
                aria-pressed={c.id === challenge.id}
                disabled={running}
                onClick={() => show(c)}
              >
                <span>{number(c)}</span>
                {c.title}
                {solved.has(c.id) && <CheckCircle2 aria-label="已通关" />}
              </button>
            ))}
          </div>
          <select
            aria-label="选择挑战"
            value={challenge.id}
            disabled={running}
            onChange={(e) => show(challenges.find((c) => c.id === e.target.value)!)}
          >
            {challenges.map((c) => (
              <option key={c.id} value={c.id}>
                {number(c)} · {c.title}
                {solved.has(c.id) ? ' · 已通关' : ''}
              </option>
            ))}
          </select>
        </aside>
        <div className="pc-main">
          <section className="pc-feature">
            <div className="pc-kicker">
              <Spade /> 挑战 {number(challenge)} <span>·</span> {challenge.name}
            </div>
            <h2>{challenge.title}</h2>
            <p>{challenge.rule}</p>
            <div className="actions">
              {running ? (
                <button onClick={() => active.current?.abort()}>
                  <Pause />
                  暂停测试
                </button>
              ) : (
                <>
                  <button onClick={() => setup({})} disabled={lib.error}>
                    <Bot />
                    模型测试
                  </button>
                  <button onClick={() => void launch()}>
                    <CirclePlay />
                    离线演示
                  </button>
                </>
              )}
            </div>
            <div className="pc-mark" aria-hidden="true">
              <Spade />
            </div>
          </section>
          <p className="pc-hint">
            随机局击败底注 8 首领即可通关。固定种子可以反复练习，每次开局都计次，练习胜利不计成绩。
          </p>
          <Tabs items={tabs} value={tab} change={setTab} />
          {running && (
            <div className="pc-notice" role="status">
              <LoaderCircle />
              {demo ? '离线演示' : (session?.model ?? '模型') + ' 运行中'} · 已交互{' '}
              {session?.turns ?? 0} 轮
              {last &&
                ' · 底注 ' +
                  last.ante +
                  (last.round ? ' · 第 ' + last.round + ' 关' : ' · 选择盲注')}{' '}
              {session?.lastCall}
            </div>
          )}
          {message && (
            <p className="pc-notice" role="status">
              {message}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {tab === 'rules' ? (
            <Method b={b} />
          ) : tab === 'ranks' ? (
            <Rankings records={rows} disabled={running} select={(r) => show(challenge, r.id)} />
          ) : (
            <>
              {rows.length > 0 && !running && (
                <div className="pc-choose row">
                  <select
                    aria-label="查看挑战记录"
                    value={demo ? 'demo' : record.id}
                    onChange={(e) => show(challenge, e.target.value)}
                  >
                    {demo && <option value="demo">离线演示</option>}
                    {rows.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} · {r.config.api} · {r.id.slice(-6)}
                      </option>
                    ))}
                  </select>
                  {!demo && !scoreChallenge(record.progress).passed && (
                    <button onClick={() => setup({ resume: record })}>
                      <Play />
                      继续挑战
                    </button>
                  )}
                </div>
              )}
              {view && last?.status === 'playing' && (
                <PlayerTable
                  progress={view.progress}
                  table={running ? session?.table : undefined}
                />
              )}
              {view ? (
                <AttemptHistory key={demo ? 'demo' : selected} view={view} demo={demo} />
              ) : (
                <div className="panel pc-empty">
                  <h3>还没有挑战记录</h3>
                  <p>选择「模型测试」连接模型，或用离线演示查看两次开局和逐步回放。</p>
                </div>
              )}
              <small className="pc-storage">
                记录仅保存在当前浏览器。可在<a href={base + 'lab/'}>我的试验</a>导出和导入。
              </small>
            </>
          )}
        </div>
      </div>
      {dialog && (
        <ChallengeConnection
          title={challenge.title}
          resume={dialog.resume}
          close={() => setup(undefined)}
          start={launch}
        />
      )}
    </>
  )
}
