import { useEffect, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Clipboard,
  Code2,
  ExternalLink,
  FlaskConical,
  RefreshCw,
  Rocket,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react'
import type { SessionView } from '../../packages/engine/local/store'
import type { forgeDashboard } from '../../packages/engine/local/blackbox-forge'

type Dashboard = ReturnType<typeof forgeDashboard>
type ForgePuzzleView = Dashboard['puzzles'][number]

interface Props {
  s: SessionView
  openSession: (id: string) => void
  refresh: (fn: (n: number) => number) => void
  notify: (msg: string) => void
  adminRequest: (path: string, data?: object) => Promise<Response>
}

export default function BlackBoxForgePanel({
  s,
  openSession,
  refresh,
  notify,
  adminRequest,
}: Props) {
  const [data, setData] = useState<Dashboard>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [editing, setEditing] = useState<
    Record<string, { title: string; rule: string; level: number; limit: number; tags: string }>
  >({})
  const [selectedAdmit, setSelectedAdmit] = useState<Record<string, boolean>>({})
  const [authorModel, setAuthorModel] = useState(s.model ?? '')
  const [authorDate, setAuthorDate] = useState(new Date().toISOString().slice(0, 10))
  const [reimplModel, setReimplModel] = useState(s.model ?? '')
  const [selftestModel, setSelftestModel] = useState(s.model ?? '')

  useEffect(() => {
    setAuthorModel((prev) => prev || s.model || '')
    setReimplModel((prev) => prev || s.model || '')
    setSelftestModel((prev) => prev || s.model || '')
  }, [s.model])

  async function load() {
    setLoading(true)
    setError('')
    try {
      const res = await adminRequest(`/sessions/${s.id}/forge`)
      const next = (await res.json()) as Dashboard
      setData(next)
      setSelectedAdmit((prev) => {
        const out = { ...prev }
        for (const p of next.puzzles) {
          if (!(p.slug in out) && p.review.decision === 'approved' && !p.admitted) {
            out[p.slug] = p.reimpl ? p.reimpl.exact : true
          }
        }
        return out
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [s.id, s.final?.sha256])

  function startEdit(p: ForgePuzzleView) {
    setEditing((prev) => ({
      ...prev,
      [p.slug]: {
        title: p.title,
        rule: p.rule,
        level: p.level,
        limit: p.limit,
        tags: p.tags.filter((t) => t !== 'auto-generate').join(', '),
      },
    }))
  }

  async function saveReview(
    slug: string,
    patch: {
      decision?: 'pending' | 'approved' | 'rejected'
      title?: string
      rule?: string
      level?: number
      limit?: number
      tags?: string[]
    },
  ) {
    setBusy('review:' + slug)
    setError('')
    try {
      const res = await adminRequest(`/sessions/${s.id}/forge/review`, {
        items: [{ slug, ...patch }],
      })
      const next = (await res.json()) as Dashboard
      setData(next)
      if (patch.decision === 'approved') {
        setSelectedAdmit((prev) => ({ ...prev, [slug]: true }))
      } else if (patch.decision === 'rejected') {
        setSelectedAdmit((prev) => ({ ...prev, [slug]: false }))
      }
      if (patch.rule !== undefined || patch.title !== undefined) {
        setEditing((prev) => {
          const copy = { ...prev }
          delete copy[slug]
          return copy
        })
      }
      notify(`已更新 ${slug} 审核状态`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function spawnChild(kind: 'reimpl' | 'selftest') {
    setBusy(kind)
    setError('')
    try {
      const model = (kind === 'reimpl' ? reimplModel : selftestModel).trim() || s.model
      const res = await adminRequest(`/sessions/${s.id}/forge/${kind}`, {
        ...(model ? { model } : {}),
      })
      const child = (await res.json()) as SessionView
      refresh((n) => n + 1)
      await load()
      notify(kind === 'reimpl' ? '已创建盲写复现子会话' : '已创建新上下文自测子会话')
      openSession(child.id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function admitSelected() {
    if (!data) return
    const slugs = data.puzzles
      .filter((p) => p.review.decision === 'approved' && !p.admitted && selectedAdmit[p.slug])
      .map((p) => p.slug)
    if (!slugs.length) {
      setError('请先勾选至少一道已通过初审且未收录的题目')
      return
    }
    if (!authorModel.trim()) {
      setError('请填写出题模型名称，收录题目必须标明出题 AI')
      return
    }
    setBusy('admit')
    setError('')
    try {
      const res = await adminRequest(`/sessions/${s.id}/forge/admit`, {
        slugs,
        model: authorModel.trim(),
        date: authorDate,
      })
      const result = (await res.json()) as {
        admitted: { id: string; file: string; title: string }[]
        forge: Dashboard
      }
      setData(result.forge)
      refresh((n) => n + 1)
      notify(
        `已收录 ${result.admitted.length} 道题到 BlackBox（${result.admitted.map((a) => a.file).join('、')}）`,
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function copyUrl(url: string) {
    await navigator.clipboard.writeText(url)
    notify('已复制子会话任务链接')
  }

  if (loading && !data) {
    return (
      <section className="panel forge-panel">
        <p className="am-hint">正在加载 BlackBox 工坊审题数据…</p>
      </section>
    )
  }

  if (!data) {
    return (
      <section className="panel forge-panel">
        <p className="am-err">{error || '无法加载工坊数据'}</p>
      </section>
    )
  }

  const approvedCount = data.puzzles.filter((p) => p.review.decision === 'approved').length
  const reimplExactCount = data.puzzles.filter((p) => p.reimpl?.exact).length
  const selftestSolvedCount = data.puzzles.filter((p) => p.selftest?.solved).length
  const admittedCount = data.admitted.length
  const admitCandidates = data.puzzles.filter(
    (p) => p.review.decision === 'approved' && !p.admitted,
  )

  return (
    <section className="panel forge-panel">
      <div className="forge-head">
        <div>
          <h3>
            <Sparkles />
            BlackBox 工坊 · 审题与收录流水线
          </h3>
          <p className="am-hint">
            共提交 {data.puzzles.length} 题 · 描述通过 {approvedCount} 题 · 盲写一致{' '}
            {reimplExactCount} 题 · 自测通过 {selftestSolvedCount} 题 · 已收录 {admittedCount} 题
          </p>
        </div>
        <button className="am-secondary" onClick={() => void load()} disabled={loading}>
          <RefreshCw />
          刷新状态
        </button>
      </div>

      {error && <p className="am-err">{error}</p>}

      {/* Step 2: 人工初审文字描述 */}
      <div className="forge-section">
        <h4>第 2 步：人工初审自然语言描述（硬性复杂度关卡）</h4>
        <div className="forge-list">
          {data.puzzles.map((p) => {
            const draft = editing[p.slug]
            const statusLabel = p.admitted
              ? `已收录 #${p.admitted.id}`
              : p.review.decision === 'approved'
                ? '描述通过'
                : p.review.decision === 'rejected'
                  ? '已淘汰'
                  : '待审核'
            const statusClass = p.admitted
              ? 'forge-tag ok'
              : p.review.decision === 'approved'
                ? 'forge-tag ok'
                : p.review.decision === 'rejected'
                  ? 'forge-tag bad'
                  : 'forge-tag'
            return (
              <article key={p.slug} className="forge-card">
                <div className="forge-card-head">
                  <div className="forge-card-title">
                    <b>{p.title}</b>
                    <code>{p.slug}</code>
                    <span className="forge-tag">{p.kind}</span>
                    <span className="forge-tag">Lv.{p.level}</span>
                    <span className="forge-tag">额度 {p.limit}</span>
                    <span className={statusClass}>{statusLabel}</span>
                  </div>
                  <div className="forge-card-actions">
                    {!p.admitted && (
                      <>
                        <button
                          className={
                            p.review.decision === 'approved' ? 'am-primary' : 'am-secondary'
                          }
                          disabled={busy === 'review:' + p.slug}
                          onClick={() => void saveReview(p.slug, { decision: 'approved' })}
                        >
                          <Check />
                          通过描述
                        </button>
                        <button
                          className="am-secondary"
                          disabled={busy === 'review:' + p.slug}
                          onClick={() => void saveReview(p.slug, { decision: 'rejected' })}
                        >
                          <X />
                          淘汰
                        </button>
                        {!draft && (
                          <button className="am-secondary" onClick={() => startEdit(p)}>
                            编辑文案/参数
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <p className="forge-desc">
                  <strong>题面：</strong>
                  {p.description}
                </p>

                {draft ? (
                  <div className="forge-edit">
                    <div className="forge-edit-row">
                      <label>
                        标题
                        <input
                          value={draft.title}
                          onChange={(e) =>
                            setEditing((prev) => ({
                              ...prev,
                              [p.slug]: { ...draft, title: e.target.value },
                            }))
                          }
                        />
                      </label>
                      <label>
                        难度 (1-5)
                        <input
                          type="number"
                          min={1}
                          max={5}
                          value={draft.level}
                          onChange={(e) =>
                            setEditing((prev) => ({
                              ...prev,
                              [p.slug]: { ...draft, level: Number(e.target.value) },
                            }))
                          }
                        />
                      </label>
                      <label>
                        额度 (1-60)
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={draft.limit}
                          onChange={(e) =>
                            setEditing((prev) => ({
                              ...prev,
                              [p.slug]: { ...draft, limit: Number(e.target.value) },
                            }))
                          }
                        />
                      </label>
                      <label>
                        附加标签（逗号分隔）
                        <input
                          value={draft.tags}
                          placeholder="process, variant"
                          onChange={(e) =>
                            setEditing((prev) => ({
                              ...prev,
                              [p.slug]: { ...draft, tags: e.target.value },
                            }))
                          }
                        />
                      </label>
                    </div>
                    <label>
                      自然语言规律（rule，5～400 字）
                      <textarea
                        rows={3}
                        value={draft.rule}
                        onChange={(e) =>
                          setEditing((prev) => ({
                            ...prev,
                            [p.slug]: { ...draft, rule: e.target.value },
                          }))
                        }
                      />
                    </label>
                    <div className="forge-card-actions">
                      <button
                        className="am-primary"
                        disabled={busy === 'review:' + p.slug}
                        onClick={() =>
                          void saveReview(p.slug, {
                            title: draft.title,
                            rule: draft.rule,
                            level: draft.level,
                            limit: draft.limit,
                            tags: draft.tags
                              .split(',')
                              .map((x) => x.trim())
                              .filter(Boolean),
                          })
                        }
                      >
                        保存修改
                      </button>
                      <button
                        className="am-secondary"
                        onClick={() =>
                          setEditing((prev) => {
                            const copy = { ...prev }
                            delete copy[p.slug]
                            return copy
                          })
                        }
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="forge-rule">
                    <strong>规律描述：</strong>
                    {p.rule}
                  </div>
                )}

                <div className="forge-meta-row">
                  <span>描述 {p.rule.length} 字</span>
                  <span>solve {p.metrics.solveLines} 行</span>
                  <span>输出 {p.metrics.uniqueOutputs} 种</span>
                  <span>标签：{p.tags.join(', ')}</span>
                </div>

                {/* Step 3 & Step 4 实测徽章 */}
                {(p.reimpl || p.selftest) && (
                  <div className="forge-checks">
                    {p.reimpl && (
                      <div className={p.reimpl.exact ? 'forge-check ok' : 'forge-check bad'}>
                        {p.reimpl.exact ? <CheckCircle2 /> : <XCircle />}
                        <span>
                          盲写复现：{p.reimpl.matched}/{p.reimpl.total}
                          {p.reimpl.exact
                            ? '（100% 一致）'
                            : p.reimpl.error
                              ? `（异常：${p.reimpl.error}）`
                              : '（存在反例差异）'}
                        </span>
                      </div>
                    )}
                    {p.selftest && (
                      <div className={p.selftest.solved ? 'forge-check ok' : 'forge-check warn'}>
                        <FlaskConical />
                        <span>
                          新上下文自测：{p.selftest.solved ? '通过' : '未通过'} · 查询{' '}
                          {p.selftest.queries} 次 · 试题 {p.selftest.answersPassed}/4 · 隐藏{' '}
                          {p.selftest.codePassed}/64 · 建议额度 {p.selftest.suggestedLimit}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {p.reimpl && p.reimpl.counterexamples.length > 0 && (
                  <details className="forge-details">
                    <summary>查看盲写复现反例（前 {p.reimpl.counterexamples.length} 条）</summary>
                    <pre>{JSON.stringify(p.reimpl.counterexamples, null, 2)}</pre>
                  </details>
                )}

                <details className="forge-details">
                  <summary>
                    <Code2 /> 查看公开样例与源码（{p.examples.length} 样例 · 4 试题）
                  </summary>
                  <pre>
                    {JSON.stringify(
                      { examples: p.examples, tests: p.tests },
                      null,
                      2,
                    )}
                  </pre>
                  <pre>{[p.validate, '', p.generate, '', p.solve].join('\n')}</pre>
                </details>
              </article>
            )
          })}
        </div>
      </div>

      {/* Step 3: 盲写复现 */}
      <div className="forge-section">
        <h4>第 3 步：遮住源码，盲写复现验证描述与代码一致</h4>
        <p className="am-hint">
          只向 AI 提供人工通过后的 <code>description</code>、<code>rule</code> 和公开样例，AI
          独立重写 <code>solve(x)</code>，控制台自动对拍 100+ 用例。
        </p>
        <div className="forge-inline-form">
          <input
            value={reimplModel}
            placeholder="复现模型名称（默认同出题模型）"
            onChange={(e) => setReimplModel(e.target.value)}
          />
          <button
            className="am-primary"
            disabled={busy === 'reimpl' || approvedCount === 0}
            onClick={() => void spawnChild('reimpl')}
          >
            创建盲写复现会话（{approvedCount} 题）
          </button>
        </div>
        {data.reimplSessions.length > 0 && (
          <div className="forge-children">
            {data.reimplSessions.map((c) => (
              <div key={c.id} className="forge-child-row">
                <span>
                  <b>{c.name}</b> · {c.model || '未填模型'} ·{' '}
                  {c.summary || (c.frozen ? '已冻结' : '待提交')}
                </span>
                <div className="forge-card-actions">
                  {c.taskUrl && (
                    <button className="am-secondary" onClick={() => void copyUrl(c.taskUrl!)}>
                      <Clipboard /> 复制链接
                    </button>
                  )}
                  <button className="am-secondary" onClick={() => openSession(c.id)}>
                    <ExternalLink /> 打开会话
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Step 4: 新上下文自测 */}
      <div className="forge-section">
        <h4>第 4 步：新上下文不限次答题自测（评估难度与额度）</h4>
        <p className="am-hint">
          在全新上下文中用同一 AI 独立探索这批黑盒题，不限制查询次数但要求尽量少查，自动记录查询次数与通过情况。
        </p>
        <div className="forge-inline-form">
          <input
            value={selftestModel}
            placeholder="自测模型名称（默认同出题模型）"
            onChange={(e) => setSelftestModel(e.target.value)}
          />
          <button
            className="am-primary"
            disabled={busy === 'selftest' || approvedCount === 0}
            onClick={() => void spawnChild('selftest')}
          >
            创建新上下文自测会话（{reimplExactCount || approvedCount} 题）
          </button>
        </div>
        {data.selftestSessions.length > 0 && (
          <div className="forge-children">
            {data.selftestSessions.map((c) => (
              <div key={c.id} className="forge-child-row">
                <span>
                  <b>{c.name}</b> · {c.model || '未填模型'} ·{' '}
                  {c.summary || (c.frozen ? '已冻结' : '待提交')}
                </span>
                <div className="forge-card-actions">
                  {c.taskUrl && (
                    <button className="am-secondary" onClick={() => void copyUrl(c.taskUrl!)}>
                      <Clipboard /> 复制链接
                    </button>
                  )}
                  <button className="am-secondary" onClick={() => openSession(c.id)}>
                    <ExternalLink /> 打开会话
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Step 5: 一键收录到 BlackBox */}
      <div className="forge-section">
        <h4>第 5 步：收录到 BlackBox 题库（标明出题模型，浏览器直接可测）</h4>
        {admitCandidates.length > 0 ? (
          <>
            <div className="forge-admit-grid">
              {admitCandidates.map((p) => (
                <label key={p.slug} className="forge-checkbox">
                  <input
                    type="checkbox"
                    checked={!!selectedAdmit[p.slug]}
                    onChange={(e) =>
                      setSelectedAdmit((prev) => ({ ...prev, [p.slug]: e.target.checked }))
                    }
                  />
                  <span>
                    <b>{p.title}</b> ({p.slug}) ·{' '}
                    {p.reimpl?.exact ? '复现一致' : p.reimpl ? '复现有差异' : '未复现'} ·{' '}
                    {p.selftest
                      ? `自测${p.selftest.solved ? '通过' : '未过'} (${p.selftest.queries}次)`
                      : '未自测'}
                  </span>
                </label>
              ))}
            </div>
            <div className="forge-inline-form">
              <input
                value={authorModel}
                placeholder="出题 AI 模型名称（必填，如 gemini-2.5-pro）"
                onChange={(e) => setAuthorModel(e.target.value)}
              />
              <input
                type="date"
                value={authorDate}
                onChange={(e) => setAuthorDate(e.target.value)}
              />
              <button
                className="am-primary"
                disabled={busy === 'admit'}
                onClick={() => void admitSelected()}
              >
                <Rocket />
                {busy === 'admit' ? '正在校验并收录…' : '收录选中题目到 BlackBox'}
              </button>
            </div>
          </>
        ) : (
          <p className="am-hint">
            {admittedCount > 0
              ? `本批通过的题目已全部收录（共 ${admittedCount} 题）。重新运行 dev/build 后即可在 BlackBox 页面直接测试。`
              : '请先在第 2 步审核通过至少一道题目。'}
          </p>
        )}
        {data.admitted.length > 0 && (
          <div className="forge-children">
            {data.admitted.map((a) => (
              <div key={a.file} className="forge-child-row">
                <span>
                  <CheckCircle2 /> #{a.id} <b>{a.title}</b> → <code>{a.file}</code>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
