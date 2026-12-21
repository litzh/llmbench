import LocalGuide from '../LocalGuide'
import { useEffect, useRef, useState } from 'react'
import {
  Bot,
  ChevronRight,
  CircleCheck,
  Download,
  FileText,
  LoaderCircle,
  RotateCcw,
  Square,
} from 'lucide-react'
import { base, download, type Benchmark } from '../../lib/data'
import type { BoxRecord, Library } from '../../lib/local'
import { hint } from '../../../../packages/engine/blackbox/puzzles.ts'
import {
  compatible,
  fixedPaperHash,
  selectionVersion,
} from '../../../../packages/engine/blackbox/version.ts'
import { puzzles } from './registry'
import {
  count,
  hiddenFor,
  prompt,
  runPuzzle,
  testsFor,
  type Progress,
} from '../../../../packages/engine/blackbox/protocol.ts'
import { Dialog, Intro } from '../ui'
import { Log, Practice, TrialView, newPlay, type Play } from './Practice'
import { Pair } from './Board'
import { checkCode } from './judge'
import ModelTest, { useModelTestLink, type TestConfig } from '../ModelTest'
import './blackbox.css'

export default function BlackBox({ b, lib }: { b: Benchmark; lib: Library }) {
  const [selected, select] = useState(puzzles[0])
  const [games, gamesSet] = useState<Record<string, Play>>({})
  const [record, view] = useState<BoxRecord>()
  const target = useRef<string | null>(null)
  const [modal, open] = useState('')
  const [notice, notify] = useState('')
  const [live, watch] = useState<Progress>()
  const [checking, check] = useState(false)
  const handle = useRef<AbortController | null>(null)
  const [elapsed, time] = useState(0)
  const start = useRef(0)
  const running = !!live
  const history = lib.records.filter(
    (r): r is BoxRecord =>
      r.kind === 'blackbox' && r.benchmark === b.id && compatible(r, b.puzzleHashes),
  )
  function readRecord(r?: BoxRecord) {
    target.current = null
    window.history.replaceState(null, '', location.pathname + (r ? '?local=' + r.id : ''))
    view(r)
    notify('')
    if (r) select(puzzles.find((q) => q.id === r.trials[0]?.id) ?? puzzles[0])
  }
  useModelTestLink(true, () => {
    if (!handle.current) open('setup')
  })
  useEffect(() => {
    target.current = new URLSearchParams(location.search).get('local')
    return () => {
      handle.current?.abort()
    }
  }, [])
  useEffect(() => {
    const r = history.find((item) => item.id === target.current)
    if (r) readRecord(r)
  }, [lib.records])
  useEffect(() => {
    if (!running) return
    const guard = (e: BeforeUnloadEvent) => e.preventDefault()
    const tick = setInterval(() => time(Math.floor((performance.now() - start.current) / 1000)), 500)
    window.addEventListener('beforeunload', guard)
    return () => {
      clearInterval(tick)
      window.removeEventListener('beforeunload', guard)
    }
  }, [running])
  const p = selected,
    play = games[p.id] ?? newPlay(p)
  const setPlay = (v: Play) => gamesSet((prev) => ({ ...prev, [p.id]: v }))
  const trial = record?.trials.find((t) => t.id === p.id)
  const state = live ?? trial ?? play
  const step = trial || (!record && play.answers) ? 2 : state.sealed ? 1 : 0
  const list = record ? record.ids.map((id) => puzzles.find((q) => q.id === id)!) : puzzles
  async function run({ url, key, options, scope, name }: TestConfig) {
    const selection = puzzles.filter((q) => scope.ids.includes(q.id))
    if (handle.current) return
    open('')
    notify('')
    target.current = null
    const controller = new AbortController(),
      signal = controller.signal
    handle.current = controller
    let version
    try {
      version = await selectionVersion(
        selection.map((t) => t.id),
        b.puzzleHashes,
      )
    } catch {
      handle.current = null
      notify('题库版本信息不可用，请重新生成题库数据并刷新页面。')
      return
    }
    let r: BoxRecord = {
      kind: 'blackbox',
      benchmark: b.id,
      ...version,
      created: Date.now(),
      id: crypto.randomUUID(),
      model: options.model,
      timeout: options.timeout,
      effort: options.effort,
      name: name || options.model + ' · ' + (selection.length === 1 ? selection[0].title : '全部例题'),
      trials: [],
    }
    view(r)
    try {
      for (const q of selection) {
        signal.throwIfAborted()
        select(q)
        start.current = performance.now()
        time(0)
        const result = await runPuzzle(q, options, url, key, signal, watch)
        if (result.submission) {
          check(true)
          result.code = await checkCode(hiddenFor(q, result), result.submission.solution, signal)
          check(false)
        }
        signal.throwIfAborted()
        r = { ...r, trials: [...r.trials, result] }
        view(r)
        if (!(await lib.update(r))) {
          notify('本地存储不可用，已停止后续请求。可下载本次记录。')
          break
        }
        if (result.error?.startsWith('接口请求失败') || result.error?.startsWith('连接失败')) break
      }
    } catch {
      notify(
        signal.aborted
          ? '已停止测试。服务商仍可能对在途请求计费。'
          : '实验意外中断，请检查浏览器和接口设置。',
      )
    } finally {
      select(selection[Math.max(0, r.trials.length - 1)])
      if (!r.trials.length) view(undefined)
      window.history.replaceState(
        null,
        '',
        location.pathname + (r.trials.length ? '?local=' + r.id : ''),
      )
      handle.current = null
      watch(undefined)
      check(false)
    }
  }
  return (
    <div className="bx">
      <div className="crumb">
        <a href={base}>评测</a>
        <ChevronRight />
        {b.topic}
      </div>
      <Intro title={b.title} desc="选择一道例题，自由查询未知函数。找到规律后，预测 4 个新输入的结果。">
        <div className="actions">
          {running ? (
            <button className="danger" onClick={() => handle.current?.abort()}>
              <Square />
              停止测试
            </button>
          ) : (
            <>
              {record && <button onClick={() => readRecord()}>手动试玩</button>}
              <button className="primary" onClick={() => open('setup')}>
                <Bot />
                模型测试
              </button>
            </>
          )}
        </div>
      </Intro>
      {!running && !record && <LocalGuide project="blackbox" compact />}
      {notice && <p role="status">{notice}</p>}
      {record?.hash === fixedPaperHash && (
        <p className="bx-sealed">旧版固定试卷 · 保留当时的用例，可能与探索输入重复。</p>
      )}
      {record && !running && record.ids.length > 1 && (
        <div className="bx-scores">
          <strong>
            完成 {record.trials.length} / {record.ids.length} 题
          </strong>
          <span>
            答案全对{' '}
            {
              record.trials.filter((t) => {
                const q = puzzles.find((x) => x.id === t.id)!
                return t.submission && count(testsFor(q, t), t.submission.answers) === q.tests.length
              }).length
            }{' '}
            题
          </span>
          <span>
            程序全部通过{' '}
            {
              record.trials.filter(
                (t) => t.code?.passed === puzzles.find((x) => x.id === t.id)?.hidden.length,
              ).length
            }{' '}
            题
          </span>
          <span>异常 {record.trials.filter((t) => t.error || t.code?.error).length} 题</span>
        </div>
      )}
      <div className="bx-frame">
        <aside>
          <div className="panel bx-nav">
            <div className="row">
              <h3>{record ? '测试题目' : '例题'}</h3>
              <small>{list.length} 题</small>
            </div>
            <div className="bx-list">
              {list.map((q) => {
                const tried = record?.trials.find((t) => t.id === q.id)
                const attempt = record ? tried : games[q.id]
                const solved = record ? tried?.submission?.answers : games[q.id]?.answers
                return (
                  <button
                    key={q.id}
                    disabled={running || (!!record && !tried)}
                    aria-pressed={q.id === p.id}
                    onClick={() => select(q)}
                  >
                    <span>{q.id}</span>
                    {q.title}
                    <small className="push">
                      {solved && attempt ? (
                        <>
                          {count(testsFor(q, attempt), solved)}/{q.tests.length}
                          <CircleCheck />
                        </>
                      ) : tried?.error ? (
                        '异常'
                      ) : record ? (
                        live && p === q ? (
                          '进行中'
                        ) : (
                          '未测试'
                        )
                      ) : (
                        q.limit + ' 次'
                      )}
                    </small>
                  </button>
                )
              })}
            </div>
          </div>
          <button className="text bx-about" onClick={() => open('method')}>
            <FileText />
            评测说明
          </button>
          {!running && history.length > 0 && (
            <label className="bx-history">
              本机实验
              <select
                aria-label="本机实验"
                value={record?.id ?? ''}
                onChange={(e) => readRecord(history.find((r) => r.id === e.target.value))}
              >
                <option value="">手动试玩</option>
                {history.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {new Date(r.created).toLocaleString()}
                  </option>
                ))}
              </select>
            </label>
          )}
        </aside>
        <div className="panel bx-main">
          <div className="row bx-rail">
            <div className="bx-steps">
              {['探索', '作答', '结果'].map((s, i) => (
                <span key={s} className={step === i ? 'active' : ''}>
                  {i > 0 && <ChevronRight />}
                  {s}
                </span>
              ))}
            </div>
            <div className="actions">
              <button className="text" onClick={() => open('prompt')}>
                <FileText />
                题面与提示词
              </button>
              {!record && (
                <button className="text" onClick={() => open('restart')}>
                  <RotateCcw />
                  重开
                </button>
              )}
              {record && !running && (
                <button
                  className="text"
                  onClick={() =>
                    download('blackbox-' + record.id + '.json', JSON.stringify(record, null, 2))
                  }
                >
                  <Download />
                  下载记录
                </button>
              )}
            </div>
          </div>
          <div className="bx-body">
            <div className="bx-heading">
              <h2>
                {p.id}　{p.title}
              </h2>
              <span className="pill teal">{record ? record.model : '手动试玩'}</span>
            </div>
            <p>{p.description}</p>
            <div className="bx-examples">
              {p.examples.map((pair, i) => (
                <Pair pair={pair} key={i} />
              ))}
            </div>
            {live ? (
              <>
                <div className="bx-sealed" role="status">
                  <LoaderCircle className="bx-loader" />
                  {checking ? '程序复测中' : live.sealed ? '已领卷 · 正在作答' : '正在探索'} · 已查询{' '}
                  {live.log.length}/{p.limit} 次 · 请求 {live.requests} · {elapsed} 秒
                </div>
                {live.paper && (
                  <details>
                    <summary>已发放的试卷</summary>
                    <pre>{JSON.stringify(live.paper.tests, null, 2)}</pre>
                  </details>
                )}
                <Log state={live} />
              </>
            ) : trial ? (
              <TrialView p={p} trial={trial} />
            ) : (
              !record && (
                <Practice
                  key={p.id}
                  p={p}
                  play={play}
                  set={setPlay}
                  next={() => select(puzzles[(puzzles.indexOf(p) + 1) % puzzles.length])}
                />
              )
            )}
          </div>
        </div>
      </div>
      {!record && <div className="bx-hint">{hint}</div>}
      {modal === 'setup' && (
        <ModelTest
          b={b}
          initialScope={p.id}
          close={() => open('')}
          run={run}
          scopes={[
            ...puzzles.map((q) => ({
              id: q.id,
              label: q.id + ' · ' + q.title,
              ids: [q.id],
              requests: q.limit + 1,
            })),
            {
              id: 'all',
              label: '全部例题 · ' + puzzles.length + ' 题',
              ids: puzzles.map((q) => q.id),
              requests: puzzles.reduce((n, q) => n + q.limit + 1, 0),
            },
          ]}
        />
      )}
      {modal === 'prompt' && (
        <Dialog kind="wide" title="题面与提示词" close={() => open('')}>
          <pre>{prompt(p, record?.timeout ?? 600)}</pre>
        </Dialog>
      )}
      {modal === 'method' && (
        <Dialog title="评测说明" close={() => open('')}>
          {b.method
            .split('\n\n')
            .map((s, i) => (s.startsWith('## ') ? <h3 key={i}>{s.slice(3)}</h3> : <p key={i}>{s}</p>))}
        </Dialog>
      )}
      {modal === 'restart' && (
        <Dialog title="重开这一题" close={() => open('')}>
          <p>将清空本题的手动查询和作答记录，重新开始一局。</p>
          <div className="bottomActions row">
            <button onClick={() => open('')}>取消</button>
            <button
              className="primary"
              onClick={() => {
                setPlay(newPlay(p))
                open('')
              }}
            >
              重新开始
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
