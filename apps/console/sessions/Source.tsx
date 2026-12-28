import { useMemo, useState } from 'react'
import { CodeXml } from 'lucide-react'
import { diffLines } from 'diff'
import type { Report, SessionView } from '@llmbench/local/store'
import { version } from './presentation'
import { useResource } from './api'

const readCode = (r: Response) => r.text()

export function Source({ s, r }: { s: SessionView; r: Report }) {
  const reports = s.reports
  const [base, setBase] = useState('')
  const url = '/' + s.id + '/results/'
  const current = useResource(url + r.testId + '/source', readCode)
  const older = useResource(base ? url + base + '/source' : '', readCode)
  const code = current?.value
  const diff = useMemo(
    () =>
      code && older?.value
        ? diffLines(older.value, code, { timeout: 100, maxEditLength: 3000 })
        : undefined,
    [code, older?.value],
  )
  return (
    <div className="panel am-source">
      <div className="am-line">
        <h2>
          <CodeXml />
          {r.filename}
        </h2>
        <select aria-label="源码对比" value={base} onChange={(e) => setBase(e.target.value)}>
          <option value="">查看当前源码</option>
          {reports
            .filter((x) => x.testId !== r.testId && !x.filename.endsWith('.zip'))
            .map((x) => (
              <option value={x.testId} key={x.testId}>
                与 {version(s, x)} 对比
              </option>
            ))}
        </select>
      </div>
      <p>SHA-256　{r.sha256}</p>
      {current?.error || older?.error ? (
        <p className="am-error">{current?.error || older?.error}</p>
      ) : !code || (base && !older?.value) ? (
        <p>读取中…</p>
      ) : !base ? (
        <pre>{code}</pre>
      ) : diff ? (
        <pre>
          {diff.map((p, i) => (
            <span key={i} className={p.added ? 'am-add' : p.removed ? 'am-del' : ''}>
              {p.value
                .split(/(?<=\n)/)
                .map((l) => (p.added ? '+ ' : p.removed ? '- ' : '  ') + l)
                .join('')}
            </span>
          ))}
        </pre>
      ) : (
        <p>改动较大，请分别查看两个版本。</p>
      )}
    </div>
  )
}
