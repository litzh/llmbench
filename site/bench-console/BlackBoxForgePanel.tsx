import { useEffect, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Clipboard,
  Code2,
  Download,
  ExternalLink,
  FlaskConical,
  RefreshCw,
  Rocket,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react'
import type { SessionView } from '../../packages/engine/local/store'
import type {
  forgeDashboard,
  previewForgePuzzles,
} from '../../packages/engine/local/blackbox-forge'

type Dashboard = ReturnType<typeof forgeDashboard>
type ForgePuzzleView = Dashboard['puzzles'][number]

interface Props {
  s: SessionView
  openSession: (id: string) => void
  refresh: (fn: (n: number) => number) => void
  notify: (msg: string) => void
  adminRequest: (path: string, data?: object) => Promise<Response>
  download: (path: string, filename: string, payload: object) => Promise<void>
}

export default function BlackBoxForgePanel({
  s,
  openSession,
  refresh,
  notify,
  adminRequest,
  download,
}: Props) {
  const sourcePanel = useRef<HTMLElement>(null)
  const [data, setData] = useState<Dashboard>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [editing, setEditing] = useState<
    Record<string, { title: string; rule: string; level: number; limit: number; tags: string }>
  >({})
  const [selectedSources, setSelectedSources] = useState<Record<string, boolean>>({})
  const [preview, setPreview] = useState<ReturnType<typeof previewForgePuzzles>>([])
  const [reviewedSources, setReviewedSources] = useState<Record<string, string>>({})
  const [authorModel, setAuthorModel] = useState(s.model ?? '')
  const [authorDate, setAuthorDate] = useState(s.final?.submittedAt.slice(0, 10) ?? '')
  const [reimplModel, setReimplModel] = useState(s.model ?? '')
  const [selftestModel, setSelftestModel] = useState(s.model ?? '')

  useEffect(() => {
    setPreview([])
    setReviewedSources({})
  }, [data, authorModel, authorDate, selectedSources, editing])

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
      setSelectedSources((prev) => ({ ...prev, [slug]: false }))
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

  async function processSelected(action: 'export' | 'preview' | 'admit') {
    if (!selected.length || !authorModel.trim() || !authorDate) return
    setBusy(action)
    setError('')
    try {
      const payload = {
        slugs: selected.map((p) => p.slug),
        model: authorModel.trim(),
        date: authorDate,
        ...(action === 'admit' ? { reviewedSources } : {}),
      }
      if (action === 'export') {
        await download('/' + s.id + '/forge/export', 'blackbox-puzzles-' + s.id + '.zip', payload)
        notify(`已导出 ${selected.length} 道题的 TS 源码，题库和收录状态未改变`)
        return
      }
      const res = await adminRequest(`/sessions/${s.id}/forge/${action}`, payload)
      if (action === 'preview') {
        setReviewedSources({})
        setPreview(await res.json())
        return
      }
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
      setPreview([])
      setReviewedSources({})
      setError((e as Error).message)
      notify((e as Error).message)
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

  const approved = data.puzzles.filter((p) => p.review.decision === 'approved' && !p.admitted)
  const verified = approved.filter((p) => p.reimpl?.exact && p.reimpl.frozen)
  const admitCandidates = verified.filter((p) => p.selftest?.frozen)
  const selected = verified.filter((p) => selectedSources[p.slug] === true)
  const pending = selected.filter((p) => !p.selftest?.frozen).length
  const changed = Object.keys(editing).length > 0
  const canExport =
    !busy && !loading && !changed && selected.length > 0 && !!authorModel.trim() && !!authorDate
  const admittedCount = data.admitted.length

  return (
    <section className="panel forge-panel">
      <div className="forge-head">
        <div>
          <h3>
            <Sparkles />
            BlackBox 工坊 · 审题与收录流水线
          </h3>
          <p className="am-hint">
            共提交 {data.puzzles.length} 题 · 待收录中初审通过 {approved.length} 题 · 盲写一致并冻结{' '}
            {verified.length} 题 · 可审核源码 {admitCandidates.length} 题 · 已收录 {admittedCount}{' '}
            题
          </p>
        </div>
        <div className="forge-card-actions">
          {verified.length > 0 && (
            <button className="am-secondary" onClick={() => sourcePanel.current?.focus()}>
              <Code2 /> 选择导出题目
            </button>
          )}
          <button className="am-secondary" onClick={() => void load()} disabled={loading || !!busy}>
            <RefreshCw /> 刷新状态
          </button>
        </div>
      </div>

      {error && <p className="am-err">{error}</p>}

      {/* Step 2: 人工初审文字描述 */}
      <div className="forge-section">
        <h4>第 2 步：人工初审自然语言描述（硬性复杂度关卡）</h4>
        <p className="am-hint">
          修改标题或规律后，请重新初审、盲写复现和自测。初审只核对文字，收录前还需单独审核完整源码。
        </p>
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
                          disabled={!!busy || !!draft}
                          onClick={() => void saveReview(p.slug, { decision: 'approved' })}
                        >
                          <Check />
                          通过描述
                        </button>
                        <button
                          className="am-secondary"
                          disabled={!!busy || !!draft}
                          onClick={() => void saveReview(p.slug, { decision: 'rejected' })}
                        >
                          <X />
                          淘汰
                        </button>
                        {!draft && (
                          <button
                            className="am-secondary"
                            disabled={!!busy}
                            onClick={() => startEdit(p)}
                          >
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
                        disabled={!!busy}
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
                          {p.reimpl.frozen ? ' · 已冻结' : ' · 尚未冻结'}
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
                          {p.selftest.frozen ? ' · 已冻结' : ' · 尚未冻结'}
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
                  <pre>{JSON.stringify({ examples: p.examples, tests: p.tests }, null, 2)}</pre>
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
            disabled={!!busy || changed || approved.length === 0}
            onClick={() => void spawnChild('reimpl')}
          >
            创建盲写复现会话（{approved.length} 题）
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
        <h4>第 4 步：新上下文自测（评估难度与额度）</h4>
        <p className="am-hint">
          仅包含盲写结果完全一致且已冻结的题目。每题最多查询 60
          次。自测未解出也可冻结，收录时保留实际成绩。
        </p>
        <div className="forge-inline-form">
          <input
            value={selftestModel}
            placeholder="自测模型名称（默认同出题模型）"
            onChange={(e) => setSelftestModel(e.target.value)}
          />
          <button
            className="am-primary"
            disabled={!!busy || changed || verified.length === 0}
            onClick={() => void spawnChild('selftest')}
          >
            创建新上下文自测会话（{verified.length} 题）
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

      {verified.length > 0 && (
        <section
          className="forge-section forge-sources"
          ref={sourcePanel}
          tabIndex={-1}
          aria-label="选择题目源码"
        >
          <div className="forge-card-head">
            <h4>
              题目源码 · 已选 {selected.length} / {verified.length} 题
            </h4>
            <button
              className="am-secondary"
              disabled={!!busy}
              onClick={() =>
                setSelectedSources(
                  selected.length === verified.length
                    ? {}
                    : Object.fromEntries(verified.map((p) => [p.slug, true])),
                )
              }
            >
              {selected.length === verified.length ? '取消全选' : '全选'}
            </button>
          </div>
          <p className="am-hint">
            盲写复现一致并冻结后即可导出。ZIP 每题一个 TS
            文件，按当前题库接续编号。导出不占用题号，也不会写入题库。手动添加前请逐题审核源码并核对编号。
          </p>
          <div className="forge-admit-grid">
            {verified.map((p) => (
              <label key={p.slug} className="forge-checkbox">
                <input
                  type="checkbox"
                  disabled={!!busy}
                  checked={selectedSources[p.slug] === true}
                  onChange={(e) => {
                    const checked = e.target.checked
                    setSelectedSources((prev) => ({ ...prev, [p.slug]: checked }))
                  }}
                />
                <span>
                  <b>{p.title}</b> <code>{p.slug}</code>
                </span>
                <span className="forge-status">
                  盲写 {p.reimpl?.matched}/{p.reimpl?.total}
                </span>
                <span className={p.selftest?.frozen ? 'forge-tag' : 'forge-tag pending'}>
                  {p.selftest?.frozen
                    ? `自测${p.selftest.solved ? '通过' : '未解出'} · 查询 ${p.selftest.queries} 次`
                    : '待自测'}
                </span>
              </label>
            ))}
          </div>
          <div className="forge-inline-form">
            <input
              aria-label="出题模型名称"
              disabled={!!busy}
              value={authorModel}
              placeholder="出题 AI 模型名称（必填，如 gemini-2.5-pro）"
              onChange={(e) => setAuthorModel(e.target.value)}
            />
            <input
              aria-label="出题日期"
              type="date"
              disabled={!!busy}
              value={authorDate}
              onChange={(e) => setAuthorDate(e.target.value)}
            />
            <button
              className="am-primary"
              disabled={!canExport}
              onClick={() => void processSelected('export')}
            >
              <Download /> {busy === 'export' ? '正在打包…' : '导出题目 TS'}
            </button>
          </div>
          {changed && <p className="am-hint">请先保存或取消正在编辑的题目。</p>}
          {(!authorModel.trim() || !authorDate) && (
            <p className="am-hint">请填写出题模型名称和日期。</p>
          )}
          {pending > 0 && (
            <p className="forge-check warn">
              已选题目中有 {pending} 道待自测，将使用当前额度。自测冻结后重新导出即可附上真实成绩。
            </p>
          )}
        </section>
      )}

      <div className="forge-section">
        <h4>第 5 步：人工审核完整源码，确认收录</h4>
        {admitCandidates.length > 0 ? (
          <>
            <p className="am-hint">
              请在上方选择已完成并冻结自测的题目。所选题目均须满足条件才能预览收录源码。
            </p>
            <div className="forge-card-actions">
              <button
                className="am-primary"
                disabled={!canExport || pending > 0}
                onClick={() => void processSelected('preview')}
              >
                <Code2 /> 预览待收录源码
              </button>
            </div>
            {preview.length > 0 && (
              <>
                <p className="forge-check warn">
                  收录后，以下源码将在本地
                  Node.js、构建环境和访客浏览器中直接执行，拥有相应环境的权限。 QuickJS
                  中的用例通过不能保证源码安全。请逐题检查完整文件，确认来源可信、没有额外操作后再勾选。
                </p>
                {preview.map((item) => (
                  <article key={item.slug} className="forge-card forge-details">
                    <b>
                      {item.title} ({item.file})
                    </b>
                    <pre tabIndex={0} aria-label={item.slug + ' 完整源码'}>
                      {item.source}
                    </pre>
                    <small>
                      SHA-256 <code>{item.sourceSha256}</code>
                    </small>
                    <label className="forge-checkbox">
                      <input
                        type="checkbox"
                        disabled={!!busy}
                        checked={reviewedSources[item.slug] === item.sourceSha256}
                        onChange={(event) => {
                          const value = event.target.checked ? item.sourceSha256 : ''
                          setReviewedSources((prev) => ({ ...prev, [item.slug]: value }))
                        }}
                      />
                      我已审核《{item.title}》的完整源码，信任并允许此版本在上述环境执行
                    </label>
                  </article>
                ))}
                <button
                  className="am-primary"
                  disabled={
                    !!busy ||
                    changed ||
                    preview.some((p) => reviewedSources[p.slug] !== p.sourceSha256)
                  }
                  onClick={() => void processSelected('admit')}
                >
                  <Rocket />
                  {busy === 'admit'
                    ? '正在校验并收录…'
                    : '确认收录已审核的 ' + preview.length + ' 道题'}
                </button>
              </>
            )}
          </>
        ) : (
          <p className="am-hint">
            {admittedCount === data.puzzles.length
              ? '本批题目已全部收录。重新构建站点后即可在 BlackBox 页面直接测试。'
              : '请先完成初审、冻结完全一致的盲写复现，再完成并冻结自测。'}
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
