import { useState } from 'react'
import { Archive, CodeXml, Download, Flag, ListVideo } from 'lucide-react'
import type { Report, SessionView } from '@llmbench/local/store'
import { statuses, time, version } from './presentation'
import { download, useResource } from './api'
import { Source } from './Source'

const readReport = (r: Response): Promise<Report> => r.json()
const readQuota = (r: Response): Promise<{ quota?: { remaining: number } }> => r.json()

export function GenericResult({
  s,
  r,
  notify,
}: {
  s: SessionView
  r: Report
  notify: (text: string) => void
}) {
  const [source, setSource] = useState(false)
  const base = '/' + s.id + '/results/' + r.testId
  const completed = r.status === 'completed'
  const detail = useResource(completed ? base : '', readReport)
  const quota = useResource(
    s.project === 'poker-rogue' ? '/' + s.id + '/status?rev=' + r.completed : '',
    readQuota,
  )
  const report = detail?.value
  const rows = report?.rows ?? []
  const columns = Object.keys(rows[0] ?? {})
  const file = (path: string, name: string) =>
    download(base + path, name).catch((e) => notify(e.message))
  return (
    <>
      <div className="am-line am-tabs">
        <div>
          <button aria-pressed={!source} onClick={() => setSource(false)}>
            <Flag />
            测试报告
          </button>
          {!r.filename.endsWith('.zip') && (
            <button aria-pressed={source} onClick={() => setSource(true)}>
              <CodeXml />
              提交内容
            </button>
          )}
        </div>
        <button className="am-secondary" onClick={() => file('/source', r.filename)}>
          <Download />
          {r.filename}
        </button>
      </div>
      {source ? (
        <Source s={s} r={r} />
      ) : (
        <>
          <section className="panel lm-summary">
            <div className="am-line">
              <h2>
                <Flag />
                {version(s, r)} · {statuses[r.status]}
              </h2>
              <span>{time(r.createdAt)}</span>
            </div>
            <h3>{r.error ?? r.summary ?? '等待裁判执行'}</h3>
            <div className="lm-meta">
              {r.total > 0 && (
                <span>
                  进度 {r.completed} / {r.total}
                </span>
              )}
              {quota?.value?.quota && <span>剩余 {quota.value.quota.remaining} 局</span>}
              {completed && (
                <span>
                  {s.final?.testId === r.testId
                    ? '已冻结'
                    : r.eligible
                      ? '符合提交条件'
                      : '仅供试跑'}
                </span>
              )}
              <span title={r.sha256}>SHA-256 {r.sha256.slice(0, 12)}…</span>
            </div>
            {!completed && !r.error && (
              <progress value={r.total ? r.completed : undefined} max={r.total || 1} />
            )}
          </section>
          {detail?.error && <p className="am-error">{detail.error}</p>}
          {rows.length > 0 && (
            <section className="panel lm-results">
              <div className="am-line">
                <h2>
                  <ListVideo />
                  测试明细
                </h2>
                <span>{rows.length} 条记录</span>
              </div>
              <div className="am-scroll">
                <table>
                  <thead>
                    <tr>
                      {columns.map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr key={i}>
                        {columns.map((c) => (
                          <td key={c}>{row[c]}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {!!report?.artifacts?.length && (
            <section className="panel lm-files">
              <div className="am-line">
                <h2>
                  <Archive />
                  测试文件
                </h2>
                <span>{report.artifacts.length} 个文件</span>
              </div>
              <div>
                {report.artifacts.map((f) => (
                  <button
                    className="am-secondary"
                    key={f}
                    onClick={() => file('/files/' + f, f.split('/').at(-1)!)}
                  >
                    <Download />
                    {f}
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  )
}
