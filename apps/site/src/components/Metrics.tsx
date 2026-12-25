import { useEffect, useState } from 'react'
import { Award, ChevronDown, FileText, ShieldCheck } from 'lucide-react'
import {
  formatMetric,
  runData,
  type Benchmark,
  type ExternalRun,
  type Item,
  type MetricsResult,
  type ReviewData,
} from '../lib/data'
import { useModelLabels } from '../lib/model'
import Review from './Review'
import { WorkDetails, WorkMetrics } from './RunDetails'
import { Badge } from './ui'

type RunPayload = MetricsResult & ReviewData

export default function Metrics({ b, items }: { b: Benchmark; items: Item[] }) {
  const { modelLabel } = useModelLabels()
  const spec = b.metrics!
  const runs = b.runs
    .filter((r): r is ExternalRun => r.protocol === 'external' && !!r.metrics)
    .toSorted((a, c) => {
      const av = a.metrics![spec.primary] ?? 0
      const cv = c.metrics![spec.primary] ?? 0
      return spec.order === 'asc' ? av - cv : cv - av
    })
  const initial =
    typeof location !== 'undefined' ? new URLSearchParams(location.search).get('run') : null
  const [selected, setSelected] = useState(
    runs.find((r) => r.id === initial)?.id ?? runs[0]?.id ?? '',
  )
  const [cache, setCache] = useState<Record<string, RunPayload>>({})
  const active = runs.find((r) => r.id === selected)
  useEffect(() => {
    if (!active || cache[active.id]) return
    let live = true
    runData<RunPayload>(b, active.id)
      .then((data) => {
        if (live) setCache((prev) => ({ ...prev, [active.id]: data }))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [b, active, cache])
  const detail = active ? cache[active.id] : undefined

  return (
    <div className="metricsBench">
      {b.method && (
        <details className="panel" style={{ padding: '16px 20px', marginBottom: 18 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, display: 'flex', gap: 8, alignItems: 'center' }}>
            <FileText size={16} />
            评测说明与题面
            <ChevronDown size={16} style={{ marginLeft: 'auto' }} />
          </summary>
          <div style={{ marginTop: 12 }}>
            {b.method.split('\n\n').map((p, i) =>
              p.startsWith('## ') ? <h3 key={i}>{p.slice(3)}</h3> : <p key={i}>{p}</p>,
            )}
            {items.map((item) => (
              <details key={item.id} style={{ marginTop: 10 }}>
                <summary style={{ cursor: 'pointer' }}>{item.title ?? item.id}</summary>
                <pre style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>{item.prompt}</pre>
              </details>
            ))}
          </div>
        </details>
      )}

      <section className="panel" style={{ padding: 20, marginBottom: 18 }}>
        <div className="row" style={{ marginBottom: 12 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
            <Award size={18} />
            成绩榜单
          </h2>
          <small className="sub push">{runs.length} 项公开成绩</small>
        </div>
        {!runs.length ? (
          <div className="empty">
            <h3>尚无公开成绩</h3>
            <p>使用统一收录命令或本地控制台提交成绩后将自动显示在此榜单。</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '8px 10px' }}>#</th>
                  <th style={{ textAlign: 'left', padding: '8px 10px' }}>模型</th>
                  {spec.columns.map((col) => (
                    <th key={col.key} style={{ textAlign: 'right', padding: '8px 10px' }}>
                      {col.label}
                    </th>
                  ))}
                  <th style={{ textAlign: 'right', padding: '8px 10px' }}>日期</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r, idx) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelected(r.id)}
                    style={{
                      cursor: 'pointer',
                      background: r.id === active?.id ? 'var(--tint, rgba(0,0,0,0.04))' : undefined,
                    }}
                  >
                    <td style={{ padding: '10px' }}>{idx + 1}</td>
                    <td style={{ padding: '10px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <Badge name={r.name} />
                        <div>
                          <b>{modelLabel({ model: r.name, effort: r.effort })}</b>
                          {r.tool && <div className="sub">{r.tool}</div>}
                        </div>
                      </div>
                    </td>
                    {spec.columns.map((col) => (
                      <td
                        key={col.key}
                        style={{
                          textAlign: 'right',
                          padding: '10px',
                          fontWeight: col.key === spec.primary ? 700 : 400,
                        }}
                      >
                        {formatMetric(r.metrics![col.key], col)}
                      </td>
                    ))}
                    <td style={{ textAlign: 'right', padding: '10px' }} className="sub">
                      {r.date}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {active && (
        <section className="panel" style={{ padding: 20 }}>
          <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
            <h2 style={{ margin: 0 }}>{modelLabel({ model: active.name, effort: active.effort })}</h2>
            {active.judge && (
              <span className="pill teal" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ShieldCheck size={14} />
                裁判：{active.judge.model}
                {active.judge.blind ? '（盲评）' : ''}
              </span>
            )}
          </div>
          <WorkMetrics run={active} />
          <div style={{ marginTop: 16 }}>
            <WorkDetails run={active} title="实验信息" />
          </div>
          {active.judge?.scores && (
            <div style={{ marginTop: 16 }}>
              <h3>裁判分项打分</h3>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {Object.entries(active.judge.scores).map(([k, v]) => (
                  <span key={k} className="pill">
                    {k}: <b>{v}</b>
                  </span>
                ))}
              </div>
            </div>
          )}
          {detail?.items && detail.items.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <h3>分项明细</h3>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left', padding: '6px 8px' }}>条目</th>
                      <th style={{ textAlign: 'left', padding: '6px 8px' }}>状态</th>
                      <th style={{ textAlign: 'right', padding: '6px 8px' }}>得分</th>
                      <th style={{ textAlign: 'left', padding: '6px 8px' }}>说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.items.map((item) => (
                      <tr key={item.id}>
                        <td style={{ padding: '6px 8px' }}>{item.title ?? item.id}</td>
                        <td style={{ padding: '6px 8px' }}>{item.status ?? '—'}</td>
                        <td style={{ textAlign: 'right', padding: '6px 8px' }}>
                          {item.score ?? '—'}
                        </td>
                        <td style={{ padding: '6px 8px' }}>{item.note ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {detail?.review && (
            <div style={{ marginTop: 18 }}>
              <h3>评测与裁判评语</h3>
              <Review data={detail} judge={active.judge} />
            </div>
          )}
        </section>
      )}
    </div>
  )
}
