import { useState } from 'react'
import { useBatchProgress } from '@llmbench/workbench-ui'
import { ArrowRight, ChevronRight, ClipboardList, History, Search } from 'lucide-react'
import { inferPreset, type HarnessRunRecord } from 'web-harness'
import { useAgentHost } from 'web-harness/ui/agentHost'
import RunComparison, { runModes } from 'web-harness/ui/RunComparison'
import type { Experiments, TestRun } from '@llmbench/workbench-ui/experimentTypes'
import { base } from '../../lib/data'
import { questionLink } from '../../lib/questionLinks'
import { Dialog } from '../ui'

const state: Record<TestRun['state'], string> = {
  ready: '就绪',
  running: '进行中',
  completed: '已结束',
  aborted: '已中止',
  interrupted: '已中断',
  paused: '已暂停',
}
const date = (n: number) =>
  new Date(n).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short', hour12: false })

export function BatchList({ ex, open }: { ex: Experiments; open: (id: string) => void }) {
  const [filter, search] = useState('')
  const [limit, setLimit] = useState(10)
  const progress = useBatchProgress(ex)
  const matches = ex.runs.filter((r) =>
    [r.title, r.profile.model, ...r.questions.flatMap((q) => [q.id, q.title])]
      .join(' ')
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  )
  return (
    <section className="lab-section">
      <div className="row lab-row">
        <h2>
          题库测试 <small>{ex.runs.length}</small>
        </h2>
        <span className="push" />
        {!!ex.runs.length && (
          <label className="search">
            <Search size={16} />
            <input
              type="search"
              placeholder="批次、题号或模型"
              aria-label="搜索测试批次"
              value={filter}
              onChange={(e) => {
                search(e.target.value)
                setLimit(10)
              }}
            />
          </label>
        )}
        <a className="bench-action" href={base + 'lab/?tab=compare'}>
          导入结果与对比 <ArrowRight size={15} />
        </a>
      </div>
      <div className="panel lab-batches">
        {!matches.length && (
          <div className="lab-zero">
            <ClipboardList size={19} />
            {ex.runs.length ? '没有匹配的测试批次' : '从题库发起的测试会按批次保存在这里。'}
            {!ex.runs.length && <a href={questionLink('all')}>去选题</a>}
          </div>
        )}
        {matches.slice(0, limit).map((r) => {
          const tier = inferPreset(r.profile.config)
          return (
            <button className="lab-batch" key={r.id} onClick={() => open(r.id)}>
              <span className="pill teal">{state[r.state]}</span>
              <div>
                <b>{r.title}</b>
                <small className="sub">
                  {r.profile.mode === 'live' ? r.profile.model : runModes[r.profile.mode]} ·{' '}
                  {tier === 'custom' ? '自定义' : tier}
                  {r.imported && ' · 已导入'}
                </small>
              </div>
              <small>{date(r.updated)}</small>
              <strong>
                {progress.get(r.id)?.size ?? 0} / {r.questions.length} 题
              </strong>
              <ChevronRight size={17} />
            </button>
          )
        })}
        {matches.length > limit && (
          <button className="ghost full" onClick={() => setLimit(limit + 20)}>
            显示更多批次
          </button>
        )}
      </div>
    </section>
  )
}

export function SessionHistory() {
  const { sessions, settings } = useAgentHost()
  const [ids, choose] = useState<string[]>([])
  const [runs, show] = useState<[HarnessRunRecord, HarnessRunRecord]>()
  const [error, report] = useState('')
  const [loading, load] = useState(false)
  if (sessions.error) return <p role="alert">历史会话存储暂不可用。</p>
  if (!sessions.summaries.length) return null
  async function compare() {
    load(true)
    report('')
    try {
      const [a, b] = await Promise.all(ids.map((id) => sessions.loadRun(id)))
      if (!a || !b) throw Error()
      show([a, b])
    } catch {
      report('无法读取所选会话，请刷新记录后重试。')
    } finally {
      load(false)
    }
  }
  return (
    <section className="lab-section">
      <div className="row lab-row">
        <h2>
          历史会话与自测 <small>{sessions.summaries.length}</small>
        </h2>
        <button className="compact push" disabled={ids.length !== 2 || loading} onClick={compare}>
          对比会话
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="panel">
        {sessions.summaries.map((r) => (
          <div key={r.id} className="row lab-session">
            <input
              type="checkbox"
              aria-label={'选择会话 ' + r.name}
              checked={ids.includes(r.id)}
              disabled={loading || (ids.length >= 2 && !ids.includes(r.id))}
              onChange={(e) =>
                choose(e.target.checked ? [...ids, r.id] : ids.filter((id) => id !== r.id))
              }
            />
            <History size={16} />
            <a
              href={base + 'harness/'}
              onClick={() => {
                settings.remember(r.id)
                try {
                  sessionStorage.removeItem('llmbench-experiment-current-v1')
                } catch {}
              }}
            >
              {r.name}
            </a>
            <small className="push">
              {r.model || runModes[r.mode]} · {r.turns} 轮 · {date(r.updated)}
            </small>
          </div>
        ))}
      </div>
      {runs && (
        <Dialog title="会话对比" kind="wide" close={() => show(undefined)}>
          <RunComparison runs={runs} onClose={() => show(undefined)} />
        </Dialog>
      )}
    </section>
  )
}
