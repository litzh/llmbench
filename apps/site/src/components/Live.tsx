import { inputNames, type SpatialBanks } from '../lib/spatial'
import { useRef, useState, useEffect } from 'react'
import { Pause, Square, Download, ArrowRight } from 'lucide-react'
import { createRun } from '@llmbench/engine/runner'
import { usage } from '@llmbench/engine/score'
import { benchUrl, download, pct, protocolName, sec, type Benchmark } from '../lib/data'
import { useModelLabels } from '../lib/model'
import type { Library, Live } from '../lib/local'
import { execute } from '../lib/live'
import { Dialog } from './ui'
import ModelTest, { type TestConfig } from './ModelTest'

export function Progress({ record, running = false }: { record: Live; running?: boolean }) {
  const { title, model } = useModelLabels().localLabels(record)
  const maze = record.scored.maze
  const r = record.experiment,
    u = usage(r),
    done = r.predictions.length,
    correct = Object.values(record.scored.results).filter((g) => g.correct).length
  const [now, time] = useState(Date.now)
  useEffect(() => {
    if (running) {
      const t = setInterval(() => time(Date.now()), 500)
      return () => clearInterval(t)
    }
  }, [running])
  const fail = r.predictions.findLast((p) => p.status === 'api_error')
  return (
    <div className="liveStats">
      <div className="row">
        <h3>{title}</h3>
        <span className="pill teal">{protocolName[r.config.protocol]}</span>
      </div>
      <small>
        {model && model + ' · '}
        {r.config.timeout}s / 题
      </small>
      <div className="row section">
        <b>
          {done} / {r.ids.length} 题
        </b>
        <small>
          {maze ? '通过' : '答对'} {correct} 题 · {pct(correct, done)}
        </small>
      </div>
      <div className="meter">
        <div style={{ width: pct(done, r.ids.length) }} />
      </div>
      <div className="summarybox">
        {maze && (
          <>
            <div className="row">
              平均分<b>{done ? maze.average.toFixed(2) : '—'}</b>
            </div>
            <div className="row">
              不可逆死局
              <b>
                {maze.dead} 次 · 其中隐蔽 {maze.hidden} 次
              </b>
            </div>
          </>
        )}
        <div className="row">
          请求次数<b>{u.requests}</b>
        </div>
        <div className="row">
          已计量 Token<b>{u.total_tokens?.toLocaleString() ?? '—'}</b>
        </div>
        <div className="row">
          未计量请求<b>{u.unmetered_requests}</b>
        </div>
        {u.cost_usd != null && (
          <div className="row">
            估计费用<b>{'$' + u.cost_usd.toFixed(4)}</b>
          </div>
        )}
      </div>
      {r.active.map((p) => (
        <div className="liveTask" key={p.id}>
          <div className="row">
            <b>第 {r.ids.indexOf(p.id) + 1} 题</b>
            <small>{running ? sec(Math.max(0, (now - p.started) / 1000)) : '中断'}</small>
          </div>
          <small>
            {p.attempts.length} 次请求
            {r.config.protocol === 'checkpoint' && ' · ' + p.checkpoints.length + ' 次检查点'}
          </small>
          {p.checkpoints.length > 0 && (
            <pre>{p.checkpoints.findLast((e) => e.answer)?.answer || '只查询时间'}</pre>
          )}
        </div>
      ))}
      {fail && (
        <p role="alert">
          有 {r.predictions.filter((p) => p.status === 'api_error').length} 次接口错误。{fail.error}
        </p>
      )}
    </div>
  )
}
interface Props {
  b: Benchmark
  spatial?: SpatialBanks
  ids?: string[]
  resume?: Live
  questionCode?: string
  lib: Library
  close: () => void
}
export default function LiveSetup({ b, spatial, ids, resume, lib, close, questionCode }: Props) {
  const old = resume?.experiment
  const [busy, start] = useState(false)
  const [error, fail] = useState('')
  const [record, progress] = useState<Live>(),
    [pausing, pause] = useState(false)
  const ref = useRef<Worker | null>(null)
  useEffect(() => {
    if (!busy) return
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [busy])

  const [batch, setBatch] = useState({ index: 0, total: 0 })
  const [completed, setCompleted] = useState<Live[]>([])
  const halted = useRef(false)
  async function submit({ options, scope, name, base, key, jobs }: TestConfig) {
    const selection = scope.ids
    const group =
      b.suites.find((s) => s.id === scope.id) ??
      b.suites.find(
        (s) => selection.length === s.ids.length && selection.every((id, i) => id === s.ids[i]),
      ) ??
      b.suites.find((s) => selection.every((id) => s.ids.includes(id))) ??
      b.suites[0]
    const queue = jobs ?? [{ b, suite: group, ids: selection, mode: 'original' as const }]
    halted.current = false
    fail('')
    start(true)
    try {
      for (const [index, job] of queue.entries()) {
        if (halted.current) break
        setBatch({ index: index + 1, total: queue.length })
        progress(undefined)
        const run = old ?? (await createRun(job.b, job.suite.id, job.ids, options, base))
        const title =
          name ||
          [
            options.model,
            options.effort,
            questionCode ?? (scope.id === 'selection' && !spatial ? '所选题目' : job.suite.title),
          ]
            .filter(Boolean)
            .join(' · ')
        const label =
          queue.length === 1 || (spatial && !name) ? title : title + ' · ' + inputNames[job.mode]
        let latest: Live | undefined
        await execute(
          run,
          job.b,
          base,
          key,
          label,
          lib,
          (w) => {
            ref.current = w
          },
          (next) => {
            latest = next
            progress(next)
          },
          resume,
        )
        ref.current = null
        if (latest?.experiment.state !== 'completed') break
        const finished = latest
        if (queue.length > 1) setCompleted((prev) => [...prev, finished])
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : '试验失败')
    } finally {
      start(false)
      ref.current = null
    }
  }
  if (!busy && !record && !error) {
    const scopes = spatial
      ? [
          {
            id: 'spatial-all',
            label: '全部结构 · ' + spatial.ids.length + ' 题',
            ids: spatial.ids,
          },
        ]
      : b.suites.map((s) => ({
          id: s.id,
          label: s.title + ' · ' + s.ids.length + ' 题',
          ids: s.ids,
        }))
    if (spatial && b.structures) {
      const tags = [...new Set(b.structures.flatMap((s) => s.tags))]
      for (const tag of tags) {
        const ids = b.structures.filter((s) => s.tags.includes(tag)).map((s) => s.id)
        scopes.push({ id: 'tag-' + tag, label: '标签 · ' + tag + ' · ' + ids.length + ' 题', ids })
      }
    }
    if (ids)
      scopes.unshift({
        id: 'selection',
        label: questionCode ? questionCode + ' · 仅本题' : '当前选择 · ' + ids.length + ' 题',
        ids,
      })
    const original = b.suites.find((s) => s.id === old?.suite)
    const defaultScope = b.scoring === 'switchmaze' ? 'sample' : b.suites.at(-1)!.id
    return (
      <ModelTest
        b={b}
        spatial={spatial}
        resume={resume}
        initialScope={old?.suite ?? (ids ? 'selection' : spatial ? 'spatial-all' : defaultScope)}
        scopes={
          old
            ? [
                {
                  id: old.suite,
                  label:
                    (original?.ids.length === old.ids.length ? original.title : '原试验选题') +
                    ' · ' +
                    old.ids.length +
                    ' 题',
                  ids: old.ids,
                },
              ]
            : questionCode
              ? scopes.slice(0, 1)
              : scopes
        }
        close={close}
        run={submit}
      />
    )
  }
  return (
    <Dialog
      title={busy ? '试验进行中' : '试验记录'}
      close={() => {
        if (!busy) close()
      }}
      kind="drawer"
    >
      <div className="runPanel">
        {batch.total > 1 && (
          <p>
            第 {batch.index} / {batch.total} 组 · 已完成 {completed.length} 组
          </p>
        )}
        {record ? <Progress record={record} running={busy} /> : busy && <p>正在校验题库…</p>}
        {completed.map((r) => (
          <a
            className="actionLink"
            key={r.id}
            href={benchUrl(r.benchmark) + '?run=' + r.id}
            target="_blank"
            rel="noopener noreferrer"
          >
            {r.name} <ArrowRight />
          </a>
        ))}
        {busy ? (
          <>
            <p>
              请保持页面打开。暂停后会先完成正在执行的题目。中止请求后服务商仍可能计费。
              {batch.total > 1 && '暂停或停止后，未启动的组需要重新选择。'}
            </p>
            <div className="actions">
              <button
                disabled={pausing || !record}
                onClick={() => {
                  halted.current = true
                  pause(true)
                  ref.current?.postMessage('pause')
                }}
              >
                <Pause />
                {pausing ? '等待当前题结束' : '暂停派题'}
              </button>
              <button
                className="danger"
                disabled={!record}
                onClick={() => {
                  halted.current = true
                  ref.current?.postMessage('stop')
                }}
              >
                <Square />
                停止
              </button>
            </div>
          </>
        ) : (
          record && (
            <>
              <p>
                {record.experiment.state === 'completed'
                  ? batch.index < batch.total
                    ? '后续组未启动，已完成的成绩保存在当前浏览器。'
                    : '已完成，结果保存在当前浏览器。'
                  : '已保留进度，可从我的试验继续。'}
              </p>
              <div className="actions">
                <a
                  className="actionLink"
                  href={import.meta.env.BASE_URL.replace(/\/?$/, '/') + 'lab/'}
                >
                  我的试验
                </a>
                <button
                  onClick={() =>
                    download(record.id + '.json', JSON.stringify(record.experiment, null, 2))
                  }
                >
                  <Download />
                  导出
                </button>
                {record.experiment.predictions.length > 0 && (
                  <a className="actionLink" href={benchUrl(record.benchmark) + '?run=' + record.id}>
                    查看结果
                    <ArrowRight />
                  </a>
                )}
              </div>
            </>
          )
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}
