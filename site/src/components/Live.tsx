import { useRef, useState, useEffect } from 'react'
import { Pause, Square, Download, ArrowRight } from 'lucide-react'
import { createRun } from '../../../packages/engine/runner.ts'
import { usage } from '../../../packages/engine/score.ts'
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
  ids?: string[]
  resume?: Live
  lib: Library
  close: () => void
}
export default function LiveSetup({ b, ids, resume, lib, close }: Props) {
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

  async function submit({ options, scope, name, base, key }: TestConfig) {
    const selection = scope.ids
    const group =
      b.suites.find((s) => s.id === scope.id) ??
      b.suites.find(
        (s) => selection.length === s.ids.length && selection.every((id, i) => id === s.ids[i]),
      ) ??
      b.suites.find((s) => selection.every((id) => s.ids.includes(id))) ??
      b.suites[0]
    const run = old ?? (await createRun(b, group.id, selection, options, base))
    const label =
      name ||
      [options.model, options.effort, scope.id === 'selection' ? '所选题目' : group.title]
        .filter(Boolean)
        .join(' · ')
    fail('')
    try {
      await execute(
        run,
        b,
        base,
        key,
        label,
        lib,
        (w) => {
          ref.current = w
          start(true)
        },
        progress,
      )
    } catch (e) {
      if (!ref.current) throw e
      fail(e instanceof Error ? e.message : '实验失败')
    } finally {
      start(false)
      ref.current = null
    }
  }
  if (!busy && !record && !error) {
    const scopes = b.suites.map((s) => ({
      id: s.id,
      label: s.title + ' · ' + s.ids.length + ' 题',
      ids: s.ids,
    }))
    if (ids) scopes.unshift({ id: 'selection', label: '当前选择 · ' + ids.length + ' 题', ids })
    const original = b.suites.find((s) => s.id === old?.suite)
    const defaultScope = b.scoring === 'switchmaze' ? 'sample' : b.suites.at(-1)!.id
    return (
      <ModelTest
        b={b}
        resume={resume}
        initialScope={old?.suite ?? (ids ? 'selection' : defaultScope)}
        scopes={
          old
            ? [
                {
                  id: old.suite,
                  label:
                    (original?.ids.length === old.ids.length ? original.title : '原实验选题') +
                    ' · ' +
                    old.ids.length +
                    ' 题',
                  ids: old.ids,
                },
              ]
            : scopes
        }
        close={close}
        run={submit}
      />
    )
  }
  return (
    <Dialog
      title={busy ? '实验进行中' : '实验记录'}
      close={() => {
        if (!busy) close()
      }}
      kind="drawer"
    >
      <div className="runPanel">
        {record ? <Progress record={record} running={busy} /> : <p>正在校验题库…</p>}
        {busy ? (
          <>
            <p>请保持页面打开。暂停后会先完成正在执行的题目。中止请求后服务商仍可能计费。</p>
            <div className="actions">
              <button
                disabled={pausing || !record}
                onClick={() => {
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
                onClick={() => ref.current?.postMessage('stop')}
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
                  ? '已完成，结果保存在当前浏览器。'
                  : '已保留进度，可从我的实验继续。'}
              </p>
              <div className="actions">
                <a className="actionLink" href={import.meta.env.BASE_URL.replace(/\/?$/, '/') + 'lab/'}>
                  我的实验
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
                  <a className="actionLink" href={benchUrl(b.id) + '?run=' + record.id}>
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
