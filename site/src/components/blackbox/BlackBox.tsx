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
import { download, type Benchmark } from '../../lib/data'
import { useModelLabels } from '../../lib/model'
import type { BoxRecord, Library } from '../../lib/local'
import {
  hint,
  puzzleScopes,
  puzzleTags,
  tagLabel,
} from '../../../../packages/engine/blackbox/puzzles.ts'
import {
  gradeAnswers,
  snapshot,
  type SavedTrial,
} from '../../../../packages/engine/blackbox/record.ts'
import {
  compatible,
  puzzleSetVersion,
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
import { BenchmarkCrumb, Dialog, Intro } from '../ui'
import { Log, Practice, TrialView, newPlay, type Play } from './Practice'
import { Pair } from './Board'
import { checkCode } from './judge'
import ModelTest, { useModelTestLink, type TestConfig } from '../ModelTest'
import './blackbox.css'

const scopes = puzzleScopes(puzzles).map(({ id, title, puzzles: group }) => ({
  id,
  label: title,
  ids: group.map((q) => q.id),
  requests: group.reduce((n, q) => n + q.limit + 1, 0),
}))
const allTags = puzzleTags(puzzles)

export default function BlackBox({ b, lib }: { b: Benchmark; lib: Library }) {
  const { localLabels, modelLabel } = useModelLabels()
  const [selected, select] = useState(puzzles[0].id)
  const [tag, setTag] = useState('')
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
    select(r?.ids[0] ?? puzzles[0].id)
  }
  function pickTag(next: string) {
    setTag(next)
    const filtered = next ? puzzles.filter((q) => q.tags.includes(next)) : puzzles
    if (filtered.length && !filtered.some((q) => q.id === selected)) select(filtered[0].id)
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
    const tick = setInterval(
      () => time(Math.floor((performance.now() - start.current) / 1000)),
      500,
    )
    window.addEventListener('beforeunload', guard)
    return () => {
      clearInterval(tick)
      window.removeEventListener('beforeunload', guard)
    }
  }, [running])
  const list = record?.questions ?? (tag ? puzzles.filter((q) => q.tags.includes(tag)) : puzzles)
  const p = list.find((q) => q.id === selected) ?? list[0]
  const play = 'evaluate' in p ? (games[p.id] ?? newPlay(p)) : undefined
  const setPlay = (v: Play) => gamesSet((prev) => ({ ...prev, [p.id]: v }))
  const trial = record?.trials.find((t) => t.id === p.id)
  const state = live ?? trial ?? play
  const step = trial || play?.answers ? 2 : state?.sealed ? 1 : 0
  const scored = list.filter((q) => q.group !== 'tool')
  const scoredTrials = record?.trials.filter((t) => scored.some((q) => q.id === t.id)) ?? []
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
      name:
        name || options.model + ' · ' + (selection.length === 1 ? selection[0].title : scope.label),
      questions: selection.map((q) => snapshot(q, options.timeout)),
      trials: [],
    }
    view(r)
    try {
      for (const q of selection) {
        signal.throwIfAborted()
        select(q.id)
        start.current = performance.now()
        time(0)
        const result: SavedTrial = await runPuzzle(q, options, url, key, signal, watch)
        if (result.submission) {
          result.grading = gradeAnswers(q, result, result.submission.answers)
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
      select(selection[Math.max(0, r.trials.length - 1)].id)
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
      <BenchmarkCrumb b={b} />
      <Intro
        title={b.title}
        desc={
          record
            ? localLabels(record).title +
              ' · 题库 ' +
              record.puzzleSetVersion +
              ' · 记录格式 v' +
              record.schemaVersion
            : '题库 ' + puzzleSetVersion + ' · 自由查询未知函数，预测 4 个新输入的结果。'
        }
      >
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
      {record && !running && record.ids.length > 1 && (
        <div className="bx-scores">
          <strong>
            完成 {scoredTrials.length} / {scored.length} 题
          </strong>
          <span>
            答案全对{' '}
            {
              scoredTrials.filter((t) => t.grading && t.grading.passed === t.grading.items.length)
                .length
            }{' '}
            题
          </span>
          <span>
            程序全部通过{' '}
            {scoredTrials.filter((t) => t.code && t.code.passed === t.paper?.hidden.length).length}{' '}
            题
          </span>
          <span>异常 {scoredTrials.filter((t) => t.error || t.code?.error).length} 题</span>
          {scored.length < list.length && <small>工具测试单独计分</small>}
        </div>
      )}
      <div className="bx-frame">
        <aside>
          <div className="panel bx-nav">
            <div className="row">
              <h3>{record ? '测试题目' : '例题'}</h3>
              <small>{list.length} 题</small>
            </div>
            {!record && allTags.length > 0 && (
              <div className="bx-tags" role="group" aria-label="按标签筛选">
                <button
                  type="button"
                  disabled={running}
                  aria-pressed={tag === ''}
                  onClick={() => pickTag('')}
                >
                  全部 {puzzles.length}
                </button>
                {allTags.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    disabled={running}
                    aria-pressed={tag === t.id}
                    onClick={() => pickTag(t.id)}
                  >
                    {t.label} {t.count}
                  </button>
                ))}
              </div>
            )}
            <div className="bx-list">
              {list.map((q) => {
                const tried = record?.trials.find((t) => t.id === q.id)
                const attempt = !record && 'evaluate' in q ? games[q.id] : undefined
                const passed =
                  tried?.grading?.passed ??
                  (attempt?.answers && 'evaluate' in q
                    ? count(testsFor(q, attempt), attempt.answers)
                    : undefined)
                return (
                  <button
                    key={q.id}
                    disabled={running || (!!record && !tried)}
                    aria-pressed={q.id === p.id}
                    onClick={() => select(q.id)}
                  >
                    <span>{q.id}</span>
                    {q.title}
                    <small className="push">
                      {passed !== undefined ? (
                        <>
                          {passed}/{tried?.grading?.items.length ?? attempt?.answers?.length}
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
                      ) : q.group === 'tool' ? (
                        '工具测试'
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
                    {localLabels(r).title} · {r.puzzleSetVersion} ·{' '}
                    {new Date(r.created).toLocaleString()}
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
              <span className="pill">{p.group === 'tool' ? '工具测试' : '难度 ' + p.level}</span>
              {(p.tags ?? []).map((t) => (
                <span className="pill" key={t}>
                  {tagLabel(t)}
                </span>
              ))}
              {p.author && (
                <span
                  className="pill"
                  title={[
                    '出题模型：' + p.author.model,
                    p.author.date ? '收录日期：' + p.author.date : '',
                    p.author.selfTest
                      ? '自测：' +
                        (p.author.selfTest.solved ? '通过' : '未通过') +
                        ' · ' +
                        p.author.selfTest.queries +
                        ' 次查询'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                >
                  出题 {p.author.model}
                </span>
              )}
              <span className="pill teal">{record ? modelLabel(record) : '手动试玩'}</span>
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
                  {checking ? '程序复测中' : live.sealed ? '已领卷 · 正在作答' : '正在探索'} ·
                  已查询 {live.log.length}/{p.limit} 次 · 请求 {live.requests} · {elapsed} 秒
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
              !record &&
              play &&
              'evaluate' in p && (
                <Practice
                  key={p.id}
                  p={p}
                  play={play}
                  set={setPlay}
                  next={() => select(list[(list.findIndex((q) => q.id === p.id) + 1) % list.length].id)}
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
          initialScope={!record && tag ? 'tag:' + tag : p.id}
          authors={Object.fromEntries(
            puzzles.filter((q) => q.author).map((q) => [q.id, q.author!.model]),
          )}
          requestsFor={(ids) =>
            ids.reduce((n, id) => n + (puzzles.find((q) => q.id === id)?.limit ?? 0) + 1, 0)
          }
          close={() => open('')}
          run={run}
          scopes={scopes}
        />
      )}
      {modal === 'prompt' && (
        <Dialog kind="wide" title="题面与提示词" close={() => open('')}>
          <pre>{'prompt' in p ? p.prompt : prompt(p, 600)}</pre>
        </Dialog>
      )}
      {modal === 'method' && (
        <Dialog title="评测说明" close={() => open('')}>
          {b.method
            .split('\n\n')
            .map((s, i) =>
              s.startsWith('## ') ? <h3 key={i}>{s.slice(3)}</h3> : <p key={i}>{s}</p>,
            )}
        </Dialog>
      )}
      {modal === 'restart' && 'evaluate' in p && (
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
