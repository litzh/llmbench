import { questionLink } from '../../lib/questionLinks'
import LocalGuide from '../LocalGuide'
import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Bot, Download, FileText, Square } from 'lucide-react'
import { download, type Benchmark } from '../../lib/data'
import { useModelLabels } from '../../lib/model'
import { boxPayload, type BoxRecord, type Library } from '../../lib/local'
import { boxCollections, puzzleScopes } from '@llmbench/blackbox/puzzles'
import { gradeAnswers, snapshot, type SavedTrial } from '@llmbench/blackbox/record'
import { compatible, puzzleSetVersion, selectionVersion } from '@llmbench/blackbox/version'
import { puzzles } from './registry'
import { hiddenFor, prompt, runPuzzle, type Progress } from '@llmbench/blackbox/protocol'
import { BenchmarkCrumb, Dialog, Intro } from '../ui'
import { Playground } from 'blackbox/ui'
import { checkCode } from 'blackbox/sandbox/browser'
import ModelTest, { useModelTestLink, type TestConfig } from '../ModelTest'
import 'blackbox/ui/style.css'

const groups = puzzleScopes(puzzles)
const batches = boxCollections
  .map(({ id, title }) => ({
    id,
    title,
    puzzles: groups.find((g) => g.id === 'batch:' + id)?.puzzles ?? [],
  }))
  .filter((batch) => batch.puzzles.length)
const scopes = groups.map(({ id, title, puzzles: group }) => ({
  id,
  label: title,
  ids: group.map((q) => q.id),
  requests: group.reduce((n, q) => n + q.limit + 1, 0),
}))

export default function BlackBox({ b, lib }: { b: Benchmark; lib: Library }) {
  const { localLabels, modelLabel } = useModelLabels()
  const [selected, select] = useState(puzzles[0].id)
  const [tag, setTag] = useState('')
  const [batch, setBatch] = useState('')
  const active = batches.find((g) => g.id === batch)
  const pool = active?.puzzles ?? puzzles
  function filterTag(value: string) {
    setTag(value)
    const url = new URL(location.href)
    if (value) url.searchParams.set('tag', value)
    else url.searchParams.delete('tag')
    window.history.replaceState(null, '', url)
  }
  function pick(id: string, group = batch) {
    select(id)
    const params = new URLSearchParams(location.search)
    params.set('case', id)
    if (group) params.set('batch', group)
    else params.delete('batch')
    params.delete('local')
    window.history.replaceState(null, '', location.pathname + '?' + params)
  }
  function pickBatch(id: string) {
    const next = batches.find((g) => g.id === id)?.puzzles ?? puzzles
    setBatch(id)
    filterTag('')
    pick(next.find((q) => q.id === selected)?.id ?? next[0].id, id)
  }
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
    setBatch('')
    setTag('')
    notify('')
    select(r?.ids[0] ?? puzzles[0].id)
  }
  useModelTestLink(true, () => {
    if (!handle.current) open('setup')
  })
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    target.current = params.get('local')
    const group = batches.find((g) => g.id === params.get('batch'))
    const available = group?.puzzles ?? puzzles
    const requested = params.get('tag') ?? ''
    const tagged = available.filter((q) => q.tags.includes(requested))
    const initial = tagged.length ? tagged : available
    setBatch(group?.id ?? '')
    setTag(tagged.length ? requested : '')
    select(initial.find((q) => q.id === params.get('case'))?.id ?? initial[0].id)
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
  const filtered = tag ? pool.filter((q) => q.tags.includes(tag)) : pool
  const list = record?.questions ?? filtered
  const intersection =
    !record && active && tag
      ? {
          id: 'filtered',
          label: active.title + ' · 当前筛选 · ' + filtered.length + ' 题',
          ids: filtered.map((q) => q.id),
          requests: filtered.reduce((n, q) => n + q.limit + 1, 0),
        }
      : undefined
  const p = list.find((q) => q.id === selected) ?? list[0]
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
        const previous = r.trials.length ? r : undefined
        r = { ...r, trials: [...r.trials, result] }
        view(r)
        try {
          r = await lib.saveProgress(r, previous)
          view(r)
        } catch {
          notify('试验已变化或本地写入失败，已停止后续请求。可下载本次记录。')
          break
        }
        if (result.error?.startsWith('接口请求失败') || result.error?.startsWith('连接失败')) break
      }
    } catch {
      notify(
        signal.aborted
          ? '已停止测试。服务商仍可能对在途请求计费。'
          : '试验意外中断，请检查浏览器和接口设置。',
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
              {!record && p && (
                <a
                  className="bench-action"
                  title="使用 Web Harness 测试当前范围，可在题库继续选题"
                  href={questionLink(
                    'blackbox-all',
                    (active || tag ? filtered : [p]).map((q) => 'B' + q.id),
                  )}
                >
                  到题库配置 · {active || tag ? filtered.length : 1} 题 <ArrowUpRight size={15} />
                </a>
              )}
              <button
                className="primary"
                onClick={() => open('setup')}
                title="使用 BlackBox 专项协议配置模型测试"
              >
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
      {!record && (
        <div className="filters bx-batches" role="group" aria-label="按批次筛选">
          {[{ id: '', title: '全部批次', puzzles }, ...batches].map((g) => (
            <button
              key={g.id}
              aria-pressed={batch === g.id}
              className={batch === g.id ? 'active' : ''}
              disabled={running}
              onClick={() => pickBatch(g.id)}
            >
              {g.title} <span>{g.puzzles.length}</span>
            </button>
          ))}
        </div>
      )}
      <Playground
        puzzles={record ? puzzles : pool}
        selected={selected}
        select={record ? select : pick}
        tag={tag}
        setTag={filterTag}
        record={record}
        player={record ? modelLabel(record) : undefined}
        live={live}
        elapsed={elapsed}
        checking={checking}
        sidebar={
          <>
            <button className="text bx-about" onClick={() => open('method')}>
              <FileText />
              评测说明
            </button>
            {!running && history.length > 0 && (
              <label className="bx-history">
                本机试验
                <select
                  aria-label="本机试验"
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
          </>
        }
        toolbar={
          <>
            <button className="text" onClick={() => open('prompt')}>
              <FileText />
              题面与提示词
            </button>
            {record && !running && (
              <button
                className="text"
                onClick={() =>
                  download(
                    'blackbox-' + record.id + '.json',
                    JSON.stringify(boxPayload(record), null, 2),
                  )
                }
              >
                <Download />
                下载记录
              </button>
            )}
          </>
        }
      />
      {modal === 'setup' && (
        <ModelTest
          b={b}
          initialScope={
            record
              ? p.id
              : (intersection?.id ?? (batch ? 'batch:' + batch : tag ? 'tag:' + tag : p.id))
          }
          authors={Object.fromEntries(
            puzzles.filter((q) => q.author).map((q) => [q.id, q.author!.model]),
          )}
          requestsFor={(ids) =>
            ids.reduce((n, id) => n + (puzzles.find((q) => q.id === id)?.limit ?? 0) + 1, 0)
          }
          close={() => open('')}
          run={run}
          scopes={intersection ? [intersection, ...scopes] : scopes}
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
    </div>
  )
}
