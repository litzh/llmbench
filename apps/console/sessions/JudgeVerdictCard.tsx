import { AlertTriangle, ArrowLeft, Download, Scale } from 'lucide-react'
import type { SessionView } from '@llmbench/local/store'
import { download } from './api'

export function EvidenceButton({ id, notify }: { id: string; notify: (text: string) => void }) {
  return (
    <button
      className="am-secondary"
      onClick={() =>
        download('/' + id + '/evidence.zip', 'evidence.zip').catch((e) => notify(e.message))
      }
    >
      <Download />
      下载证据包
    </button>
  )
}

export function VerdictDetails({ verdict }: { verdict: NonNullable<SessionView['verdict']> }) {
  return (
    <>
      {verdict.scores && (
        <div className="lm-chips">
          {Object.entries(verdict.scores).map(([k, v]) => (
            <span key={k}>
              {k}: <b>{v}</b>
            </span>
          ))}
        </div>
      )}
      {!!verdict.flags?.length && (
        <div className="lm-flags">
          {verdict.flags.map((f) => (
            <span key={f}>
              <AlertTriangle />
              {f}
            </span>
          ))}
        </div>
      )}
    </>
  )
}

export function JudgeVerdictCard({
  s,
  openSession,
  notify,
  stale,
}: {
  notify: (text: string) => void
  stale: boolean
  s: SessionView
  openSession: (id: string) => void
}) {
  return (
    <section className="panel lm-workflow">
      <div className="am-line">
        <h2>
          <Scale />
          盲评裁判会话
        </h2>
        <div className="am-actions">
          <EvidenceButton id={s.id} notify={notify} />
          {s.targetSessionId && (
            <button className="am-secondary" onClick={() => openSession(s.targetSessionId!)}>
              <ArrowLeft />
              返回参测会话
            </button>
          )}
        </div>
      </div>
      {stale && <p className="lm-hint">证据已过期，请返回参测会话创建新的盲评任务。</p>}
      {s.verdict ? (
        <div className="lm-stage">
          <b>评审结论：{s.verdict.summary}</b>
          <VerdictDetails verdict={s.verdict} />
          <div className="lm-verdict-body">
            <h4>review.md</h4>
            <pre>{s.verdict.review}</pre>
            {s.verdict.strategy && (
              <>
                <h4>strategy.md</h4>
                <pre>{s.verdict.strategy}</pre>
              </>
            )}
          </div>
        </div>
      ) : stale || s.closedAt ? null : (
        <div className="lm-stage">
          <p className="lm-sub">
            先下载证据包检查匿名性，再将「复制发题提示词」的内容发给独立裁判。裁判冻结{' '}
            <code>verdict.json</code> 后，返回参测会话收录。
          </p>
        </div>
      )}
    </section>
  )
}
