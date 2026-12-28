import { useState, type SubmitEvent } from 'react'
import { Check, ExternalLink, Play, Scale, Sparkles } from 'lucide-react'
import type { SessionView } from '@llmbench/local/store'
import { request } from './api'
import { statuses } from './presentation'
import { EvidenceButton, VerdictDetails } from './JudgeVerdictCard'
import { PublishStage } from './PublishStage'

export function WorkflowPanel({
  s,
  openSession,
  refresh,
  reloadMeta,
  notify,
}: {
  s: SessionView
  openSession: (id: string) => void
  refresh: () => void
  reloadMeta: () => void
  notify: (info: string) => void
}) {
  const [evalBusy, setEvalBusy] = useState(false)
  const [judgeModel, setJudgeModel] = useState('')
  const [judgeTool, setJudgeTool] = useState('')
  const [judgeEffort, setJudgeEffort] = useState('')
  const [judgeBusy, setJudgeBusy] = useState(false)
  const [pubBusy, setPubBusy] = useState(false)
  const audio = s.project === 'strudel-ear'

  const needsFormal = audio || s.project === 'switchrun' || s.project === 'poker-rogue'
  const evalDone = s.evaluation?.status === 'completed'
  const evaluating = evalBusy || s.evaluation?.status === 'running'
  const canProceed = !!s.model && !evaluating && (!needsFormal || evalDone)

  async function runEvaluate() {
    setEvalBusy(true)
    try {
      await request('/' + s.id + '/evaluate', {})
      notify(s.project === 'html' ? '已启动运行态截图与报错取证' : '已启动正式复测，进度会自动刷新')
      refresh()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setEvalBusy(false)
    }
  }

  async function createJudge(e: SubmitEvent) {
    e.preventDefault()
    if (!canProceed || !judgeModel.trim()) return
    setJudgeBusy(true)
    try {
      const created: SessionView = await (
        await request('/' + s.id + '/judge', {
          model: judgeModel.trim(),
          tool: judgeTool.trim() || undefined,
          effort: judgeEffort.trim() || undefined,
        })
      ).json()
      setJudgeModel('')
      setJudgeTool('')
      setJudgeEffort('')
      notify('已创建盲评裁判会话，可直接复制发题提示词交给裁判 AI')
      refresh()
      openSession(created.id)
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setJudgeBusy(false)
    }
  }

  return (
    <section className="panel lm-workflow">
      <div className="am-line">
        <h2>
          <Sparkles />
          后处理与收录流水线
        </h2>
        {s.published && (
          <span className="lm-badge-ok">
            <Check />
            已收录 · {s.published.benchmark}/{s.published.id}
          </span>
        )}
      </div>

      {/* Stage 1: Formal Evaluation / Runtime Inspection */}
      <div className="lm-stage">
        <div className="am-line">
          <div>
            <b>
              1.{' '}
              {s.project === 'html'
                ? '运行态取证（可选）'
                : audio
                  ? '听音复现评分'
                  : '正式复测（收录前必做）'}
            </b>
            <p className="lm-sub">
              {audio
                ? '按冻结的代码离线渲染并计算四维得分，按选定曲目分榜。评分完成后可下载归档试听。'
                : s.project === 'switchrun'
                  ? '在保密 + 公开共 27 张正式地图上评测并生成回放。'
                  : s.project === 'poker-rogue'
                    ? '在 1,000 局正式种子上对照测试并自动抽取代表性回放。'
                    : '用无头 Chromium 打开作品并采集截图与控制台报错，供盲评裁判审阅。'}
            </p>
          </div>
          <button
            className={evalDone ? 'am-secondary' : 'am-primary'}
            disabled={evaluating || pubBusy || judgeBusy}
            onClick={runEvaluate}
          >
            <Play />
            {evaluating
              ? '执行中…'
              : evalDone
                ? '重新执行'
                : s.project === 'html'
                  ? '采集运行态'
                  : audio
                    ? '开始评分'
                    : '开始正式复测'}
          </button>
        </div>
        {s.evaluation && (
          <div className={`lm-eval-box ${s.evaluation.status}`}>
            <span>
              {statuses[s.evaluation.status]}
              {s.evaluation.summary ? ' · ' + s.evaluation.summary : ''}
            </span>
            {s.evaluation.error && s.evaluation.error !== s.evaluation.summary && (
              <p className="am-error">{s.evaluation.error}</p>
            )}
            {s.evaluation.status === 'running' && <progress />}
          </div>
        )}
      </div>

      {/* Stage 2: LLM-as-Judge Blind Review */}
      {!audio && (
        <div className="lm-stage">
          <div className="am-line">
            <div>
              <b>2. LLM-as-Judge 盲评裁判</b>
              <p className="lm-sub">
                由独立 AI 按统一细则评阅。发题前可下载证据包，检查作品内容和截图是否暴露身份。
              </p>
            </div>
          </div>
          {!s.model && (
            <p className="lm-hint">请先在上方「测试信息与用量记录」填写并保存参评模型。</p>
          )}
          {needsFormal && !evalDone && (
            <p className="lm-hint">正式复测完成后可创建盲评任务并收录。</p>
          )}
          {!needsFormal && !evalDone && !evaluating && (
            <p className="lm-hint">当前仅提供静态证据。若需要运行截图，请先完成取证。</p>
          )}
          {s.judges.some((j) => j.stale) && (
            <p className="lm-hint">标记为「已过期」的评审与当前证据不匹配，无法用于收录。</p>
          )}
          <form className="lm-inline-form lm-judge-form" onSubmit={createJudge}>
            <input
              required
              aria-label="裁判模型"
              list="registered-models"
              placeholder="裁判模型（必填）"
              value={judgeModel}
              onChange={(e) => setJudgeModel(e.target.value)}
            />
            <input
              aria-label="裁判工具"
              placeholder="裁判工具（可选）"
              value={judgeTool}
              onChange={(e) => setJudgeTool(e.target.value)}
            />
            <input
              aria-label="裁判推理档位"
              placeholder="推理档位（可选）"
              value={judgeEffort}
              onChange={(e) => setJudgeEffort(e.target.value)}
            />
            <button
              className="am-secondary"
              disabled={!canProceed || !judgeModel.trim() || judgeBusy || pubBusy}
            >
              <Scale />
              {judgeBusy ? '准备证据包…' : '创建盲评任务'}
            </button>
          </form>
          {s.judges.length > 0 && (
            <div className="lm-judge-list">
              {s.judges.map((j) => (
                <div key={j.id} className="lm-judge-card">
                  <div className="am-line">
                    <div>
                      <b>{j.name}</b>
                      <span>
                        {' · '}
                        {j.stale
                          ? '已过期'
                          : j.frozen
                            ? '已冻结结论'
                            : j.closed
                              ? '已关闭'
                              : '等待裁判提交'}
                      </span>
                    </div>
                    <div className="am-actions">
                      <EvidenceButton id={j.id} notify={notify} />
                      <button className="am-secondary" onClick={() => openSession(j.id)}>
                        <ExternalLink />
                        打开裁判会话
                      </button>
                    </div>
                  </div>
                  {j.verdict && (
                    <div className="lm-verdict-mini">
                      <p>{j.verdict.summary}</p>
                      <VerdictDetails verdict={j.verdict} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <PublishStage
        s={s}
        refresh={refresh}
        reloadMeta={reloadMeta}
        notify={notify}
        canProceed={canProceed}
        judgeBusy={judgeBusy}
        pubBusy={pubBusy}
        setPubBusy={setPubBusy}
      />
    </section>
  )
}
