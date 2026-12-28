import { useState, type SubmitEvent } from 'react'
import { Rocket } from 'lucide-react'
import type { SessionView } from '@llmbench/local/store'
import { request } from './api'

function suggestId(model?: string, effort?: string, tool?: string, scope?: string) {
  return [model, effort, tool, scope]
    .filter(Boolean)
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/[.-]{2,}/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 100)
    .replace(/[.-]+$/, '')
}

export function PublishStage({
  s,
  refresh,
  reloadMeta,
  notify,
  canProceed,
  judgeBusy,
  pubBusy,
  setPubBusy,
}: {
  s: SessionView
  refresh: () => void
  reloadMeta: () => void
  notify: (info: string) => void
  canProceed: boolean
  judgeBusy: boolean
  pubBusy: boolean
  setPubBusy: (value: boolean) => void
}) {
  const frozenJudges = s.judges.filter((j) => !j.stale && j.frozen && j.verdict)
  const [pubOpen, setPubOpen] = useState(false)
  const [customId, setCustomId] = useState<string>()
  const audio = s.project === 'strudel-ear'
  const pubId =
    customId ??
    s.published?.id ??
    suggestId(s.model, s.effort, s.tool, audio ? s.option : undefined)
  const [pubDate, setPubDate] = useState(
    (s.final?.submittedAt ?? new Date().toISOString()).slice(0, 10),
  )
  // Track an explicit choice separately from the default while verdicts arrive by polling.
  const [draft, setDraft] = useState<{ judgeId: string; review?: string; strategy?: string }>()
  const pubJudgeId = draft?.judgeId ?? frozenJudges[0]?.id ?? ''
  const verdict = frozenJudges.find((j) => j.id === pubJudgeId)?.verdict
  const staleSelection = !!pubJudgeId && !verdict
  const pubReview = draft?.review ?? verdict?.review ?? ''
  const pubStrategy = draft?.strategy ?? verdict?.strategy ?? ''
  const [pubRegister, setPubRegister] = useState(true)
  const [pubOverwrite, setPubOverwrite] = useState(false)

  async function runPublish(e: SubmitEvent) {
    e.preventDefault()
    if (!canProceed || staleSelection) return
    setPubBusy(true)
    try {
      const res = await (
        await request('/' + s.id + '/publish', {
          benchmark: s.benchmark,
          id: pubId.trim(),
          registerModel: pubRegister,
          date: pubDate.trim() || undefined,
          judgeSessionId: pubJudgeId || null,
          review: pubReview.trim(),
          strategy: s.project === 'poker-rogue' ? pubStrategy.trim() : undefined,
          overwrite: pubOverwrite,
        })
      ).json()
      notify(`已收录到 ${res.published.dir} 并重建站点数据`)
      setPubOpen(false)
      setPubOverwrite(false)
      refresh()
      reloadMeta()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setPubBusy(false)
    }
  }

  return (
    <div className="lm-stage">
      <div className="am-line">
        <div>
          <b>{audio ? 2 : 3}. 一键收录到站点</b>
          {audio && !s.model && <p className="lm-hint">请先在上方填写并保存参评模型。</p>}
          <p className="lm-sub">
            自动写入 <code>content/benchmarks/{s.benchmark}/runs/</code>，校验并重建站点数据。
          </p>
        </div>
        <button
          className="am-primary"
          disabled={!canProceed || judgeBusy || pubBusy}
          onClick={() => setPubOpen(!pubOpen)}
        >
          <Rocket />
          {pubOpen ? '收起表单' : s.published ? '重新收录 / 更新' : '展开收录表单'}
        </button>
      </div>
      {pubOpen && canProceed && (
        <form className="lm-pub-form" onSubmit={runPublish}>
          <p className="lm-sub">
            收录模型为 <strong>{[s.model, s.effort, s.tool].filter(Boolean).join(' · ')}</strong>
            ，如需修改模型、工具、档位或用量，请先在上方保存测试信息。
          </p>
          <div className="lm-pub-grid">
            <label>
              目标评测
              <input value={s.benchmark} readOnly />
            </label>
            <label>
              实验目录 ID
              <input
                required
                placeholder="如 gemini-2.5-pro-high-cli"
                value={pubId}
                maxLength={100}
                pattern="[a-z0-9]+(?:(?:[.]|-)[a-z0-9]+)*"
                title="实验 ID 由小写字母和数字组成，可用点或中划线分隔"
                onChange={(e) => setCustomId(e.target.value)}
              />
            </label>
            <label>
              测试日期
              <input type="date" value={pubDate} onChange={(e) => setPubDate(e.target.value)} />
            </label>
          </div>
          {(frozenJudges.length > 0 || staleSelection) && (
            <label>
              引用盲评裁判结论
              <select value={pubJudgeId} onChange={(e) => setDraft({ judgeId: e.target.value })}>
                <option value="">不关联裁判元数据</option>
                {staleSelection && (
                  <option disabled value={pubJudgeId}>
                    原结论已过期，请重新选择
                  </option>
                )}
                {frozenJudges.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.name} · {j.verdict?.summary}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            评语（review.md，支持 Markdown）{verdict && ' · 已载入盲评结论，修改后会标记人工修订'}
            <textarea
              rows={7}
              value={pubReview}
              required={!!verdict}
              onChange={(e) => setDraft({ ...draft, judgeId: pubJudgeId, review: e.target.value })}
              placeholder={verdict ? '请填写至少 20 字的评语' : '可留空，或在此填写评语'}
              minLength={verdict ? 20 : undefined}
            />
          </label>
          {s.project === 'poker-rogue' && (
            <label>
              策略说明（strategy.md）
              <textarea
                rows={4}
                value={pubStrategy}
                required={!!verdict}
                onChange={(e) =>
                  setDraft({ ...draft, judgeId: pubJudgeId, strategy: e.target.value })
                }
                placeholder={verdict ? '请填写至少 20 字的策略说明' : '策略思路与实现要点（可选）'}
                minLength={verdict ? 20 : undefined}
              />
            </label>
          )}
          <div className="lm-pub-checks">
            <label className="lm-check">
              <input
                type="checkbox"
                checked={pubRegister}
                onChange={(e) => setPubRegister(e.target.checked)}
              />
              未注册的模型自动加入模型库
            </label>
            <label className="lm-check">
              <input
                type="checkbox"
                checked={pubOverwrite}
                onChange={(e) => setPubOverwrite(e.target.checked)}
              />
              允许覆盖已有同 ID 目录
            </label>
          </div>
          <div className="am-actions">
            <button className="am-primary" disabled={pubBusy || staleSelection || judgeBusy}>
              <Rocket />
              {pubBusy ? '正在收录并校验构建…' : '确认收录并重建数据'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
