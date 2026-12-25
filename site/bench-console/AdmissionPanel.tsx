import { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  FileSearch,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import type {
  AdmissionList,
  AdmissionPreview,
  AdmissionReceipt,
} from '../../packages/engine/local/admission'
import './admission.css'

type Props = {
  call: <T>(action: string, payload?: unknown) => Promise<T>
  openRun: (id: string) => void
}
type Item = AdmissionList['items'][number]
const origin: Record<Item['source'], string> = {
  imported: '结果包导入',
  external: '外部执行',
  managed: '本机执行',
  manual: '手动',
  demo: '演示',
}
const options = {
  confirmSource: false,
  verifyPrograms: false,
  answers: true,
  prompts: false,
  replies: false,
  tools: false,
  programs: false,
}
const date = (timestamp: number) => new Date(timestamp).toLocaleString('zh-CN', { hour12: false })
function Toggle({
  text,
  checked,
  onChange,
  disabled,
}: {
  text: string
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  return (
    <label>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {text}
    </label>
  )
}
function Selection({
  items,
  select,
  selected,
  openRun,
}: {
  items: Item[]
  select: (ids: Set<string>) => void
  selected: Set<string>
  openRun: Props['openRun']
}) {
  const eligible = items.filter((i) => !i.reason)
  function check(rows: Item[], value: boolean) {
    const ids = new Set(selected)
    rows.forEach((item) => (value ? ids.add(item.id) : ids.delete(item.id)))
    select(ids)
  }
  return (
    <div className="admission-grid">
      <table>
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                aria-label="选择本页可收录作答"
                disabled={!eligible.length}
                checked={eligible.length > 0 && eligible.every((i) => selected.has(i.id))}
                onChange={(e) => check(eligible, e.target.checked)}
              />
            </th>
            <th>题目与批次</th>
            <th>模型与配置</th>
            <th>执行来源</th>
            <th>原成绩</th>
            <th>收录状态</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id} data-selected={selected.has(i.id)}>
              <td>
                <input
                  type="checkbox"
                  aria-label={'选择 ' + i.questionId + ' ' + i.id.slice(0, 8)}
                  disabled={!!i.reason}
                  checked={selected.has(i.id)}
                  onChange={(e) => check([i], e.target.checked)}
                />
              </td>
              <td>
                <button
                  className="text"
                  title={'查看批次 ' + i.title}
                  onClick={() => openRun(i.runId)}
                >
                  {i.questionId} · v{i.version} <ArrowUpRight size={13} />
                </button>
                <span title={i.title}>{i.title}</span>
              </td>
              <td>
                {i.model}
                <span title={i.profileId}>
                  {i.profileId.slice(0, 10)}
                  {i.retryOf ? ' · 重试' : ''}
                  {i.program ? ' · 有程序' : ''}
                </span>
              </td>
              <td>
                {origin[i.source]}
                <span title={i.id}>{date(i.startedAt)}</span>
              </td>
              <td>{i.score === undefined ? '—' : i.score + ' / ' + i.maxScore}</td>
              <td>{i.reason || <b>待收录</b>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Preview({ preview }: { preview: AdmissionPreview }) {
  const { review, warnings } = preview
  return (
    <>
      <section>
        <h3>
          <ShieldCheck size={18} /> 已复判 {review.attempts.length} 次作答
        </h3>
        {warnings.map((w) => (
          <p className="admission-warning" key={w}>
            {w}
          </p>
        ))}
        <div className="admission-grid">
          <table>
            <thead>
              <tr>
                <th>题目</th>
                <th>登记模型</th>
                <th>来源</th>
                <th>复判成绩</th>
                <th>程序通过</th>
                <th>公开答案</th>
              </tr>
            </thead>
            <tbody>
              {review.attempts.map((a, i) => {
                const e = review.evaluations[i]
                const model = review.profiles.find((p) => p.id === a.profileId)!
                return (
                  <tr key={a.id}>
                    <td>
                      {a.questionId} · v{a.version}
                      <span>{a.id.slice(0, 8)}</span>
                    </td>
                    <td>
                      {model.modelId}
                      <span>{a.profileId.slice(0, 10)}</span>
                    </td>
                    <td>{origin[a.source]}</td>
                    <td>
                      {e.score} / {e.maxScore}
                    </td>
                    <td>{e.program ? e.program.passed + ' / ' + e.program.total : '—'}</td>
                    <td>
                      <code>
                        {a.answer === undefined
                          ? a.status === 'zero'
                            ? '未有效交卷'
                            : '已隐藏'
                          : JSON.stringify(a.answer)}
                      </code>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p>
          将新增 {preview.path}，并按需写入独立配置文件。系统会先备份工作区，随后重建站点数据。Git
          提交由你自行处理。
        </p>
        <details>
          <summary>查看所有将公开的字段与附件</summary>
          <pre>{JSON.stringify(review, null, 2)}</pre>
        </details>
      </section>
    </>
  )
}

export default function AdmissionPanel({ call, openRun }: Props) {
  const [data, setData] = useState<AdmissionList>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [selected, setSelected] = useState(new Set<string>())
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [flags, setFlags] = useState(options)
  const [preview, setPreview] = useState<AdmissionPreview>()
  const [receipt, setReceipt] = useState<AdmissionReceipt>()
  const [agreed, setAgreed] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const api = useRef(call)
  api.current = call
  function top() {
    root.current?.scrollTo({ top: 0 })
  }
  async function work(label: string, action: () => Promise<void>) {
    if (busy) return
    setError('')
    setBusy(label)
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试')
      top()
    } finally {
      setBusy('')
    }
  }
  async function refresh() {
    const next = await api.current<AdmissionList>('list')
    setData(next)
    setSelected(new Set())
    setMapping({})
    setFlags(options)
  }
  useEffect(() => {
    void work('加载中', refresh)
  }, [])
  const eligible = data?.items.filter((i) => !i.reason) ?? []
  const visible = (showAll ? (data?.items ?? []) : eligible).filter((i) =>
    [i.id, i.questionId, i.title, i.model, i.profileId, origin[i.source]]
      .join(' ')
      .toLowerCase()
      .includes(keyword.trim().toLowerCase()),
  )
  const chosen = eligible.filter((i) => selected.has(i.id))
  const byProfile = new Map<string, Item>()
  for (const item of chosen) {
    if (!byProfile.get(item.profileId)?.modelId) byProfile.set(item.profileId, item)
  }
  const profiles = Array.from(byProfile.values())
  const unofficial = chosen.some((i) => i.source !== 'managed')
  const programs = chosen.some((i) => i.program)
  const model = (item: Item) =>
    mapping[item.profileId] ?? byProfile.get(item.profileId)?.modelId ?? ''
  const complete =
    chosen.length > 0 &&
    chosen.length <= 500 &&
    profiles.every((i) => data?.models.some((m) => m.id === model(i))) &&
    (!unofficial || flags.confirmSource) &&
    (!programs || !flags.replies || flags.programs)
  const prepare = () =>
    work('本地复判中', async () => {
      const items = chosen.map((i) => ({ id: i.id, modelId: model(i) }))
      const next = await call<AdmissionPreview>('preview', { items, ...flags })
      setPreview(next)
      setReceipt(undefined)
      setAgreed(false)
      top()
    })
  const publish = () =>
    work('正在写入和构建', async () => {
      const result = await call<AdmissionReceipt>('publish', {
        token: preview!.token,
        confirm: true,
      })
      setReceipt(result)
      setPreview(undefined)
      setSelected(new Set())
      top()
      await refresh()
    })
  return (
    <div className="admission-panel" ref={root}>
      <div className="admission-page">
        <div className="admission-header">
          <div>
            <h2>{preview ? '确认公开内容' : '选择作答'}</h2>
            <p>
              {preview
                ? '请核对复判成绩和公开字段，预览有效期为 15 分钟。'
                : '逐条选取真实模型作答，复判后写入项目。可收录部分题目。'}
            </p>
          </div>
          {preview ? (
            <button
              disabled={!!busy}
              onClick={() => {
                setPreview(undefined)
                setError('')
              }}
            >
              <ArrowLeft size={16} />
              返回调整
            </button>
          ) : (
            <button
              className="compact"
              disabled={!!busy}
              onClick={() => void work('刷新中', refresh)}
            >
              <RefreshCw size={15} />
              刷新
            </button>
          )}
        </div>
        {error && (
          <p className="admission-error" role="alert">
            {error}
          </p>
        )}
        {receipt && (
          <div className="admission-success" role="status">
            <strong>
              <CheckCircle2 size={16} /> 已收录 {receipt.count} 条成绩
            </strong>
            <p>{receipt.path}</p>
            <p>备份 {receipt.backup}</p>
            {receipt.warning && <p>{receipt.warning}</p>}
          </div>
        )}
        {preview ? (
          <>
            <Preview preview={preview} />
            <div className="admission-actions">
              <Toggle
                text="我已核对成绩、来源和全部公开内容"
                checked={agreed}
                onChange={setAgreed}
              />
              <button
                className="primary"
                disabled={!agreed || !!busy}
                onClick={() => void publish()}
              >
                <Archive size={16} />
                {busy || '确认写入项目'}
              </button>
            </div>
          </>
        ) : data ? (
          <>
            <section>
              <div className="admission-header">
                <h3>可收录 {eligible.length} 条</h3>
                <input
                  aria-label="搜索作答"
                  type="search"
                  placeholder="搜索题号、模型或批次"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                />
                <Toggle
                  text={'显示全部 ' + data.items.length + ' 条'}
                  checked={showAll}
                  onChange={setShowAll}
                />
              </div>
              {visible.length ? (
                <Selection
                  items={visible}
                  openRun={openRun}
                  selected={selected}
                  select={(ids) => {
                    setSelected(ids)
                    setFlags({ ...options, answers: flags.answers })
                  }}
                />
              ) : (
                <div className="admission-empty">
                  <Archive size={25} />
                  <strong>
                    {eligible.length || keyword ? '没有符合条件的作答' : '暂无待收录成绩'}
                  </strong>
                  <p>
                    {eligible.length || keyword
                      ? '请调整搜索条件。'
                      : '可从题库或测试任务发起模型测试，也可以在成绩与比较中导入结果包。手动与演示作答仅供调试。'}
                  </p>
                </div>
              )}
            </section>
            {!!chosen.length && (
              <>
                <section>
                  <h3>登记模型</h3>
                  <p>将每个配置对应到项目登记的模型。缺少模型时，请先在专项评测中登记。</p>
                  {profiles.map((i) => (
                    <label className="admission-map" key={i.profileId}>
                      <span>
                        {i.model} · {i.profileId.slice(0, 10)}
                      </span>
                      <select
                        value={model(i)}
                        disabled={i.mapped}
                        aria-label={'登记模型 ' + i.model + ' ' + i.profileId.slice(0, 10)}
                        onChange={(e) => {
                          setMapping({ ...mapping, [i.profileId]: e.target.value })
                          setFlags({ ...flags, confirmSource: false })
                        }}
                      >
                        <option value="">选择模型</option>
                        {data.models.map((m) => (
                          <option value={m.id} key={m.id}>
                            {m.name} · {m.id}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  {unofficial && (
                    <div className="admission-warning">
                      <p>本地复判只验证答案。导入或外部作答将保留原执行来源。</p>
                      <Toggle
                        text="我已核实所选外部作答的模型和来源"
                        checked={flags.confirmSource}
                        onChange={(confirmSource) => setFlags({ ...flags, confirmSource })}
                      />
                    </div>
                  )}
                </section>
                <section>
                  <h3>公开范围</h3>
                  <p>
                    默认公开模型参数、有效配置、题目版本、执行来源、用量、得分和最终答案。连接地址与凭据保留在本机。
                  </p>
                  <div className="admission-checks">
                    <Toggle
                      text="最终答案"
                      checked={flags.answers}
                      onChange={(answers) =>
                        setFlags({
                          ...flags,
                          answers,
                          replies: answers && flags.replies,
                          tools: answers && flags.tools,
                        })
                      }
                    />
                    <Toggle
                      text="系统提示词"
                      checked={flags.prompts}
                      onChange={(prompts) => setFlags({ ...flags, prompts })}
                    />
                    <Toggle
                      text="逐轮回复与推理"
                      disabled={!flags.answers}
                      checked={flags.replies}
                      onChange={(replies) =>
                        setFlags({ ...flags, replies, tools: replies && flags.tools })
                      }
                    />
                    <Toggle
                      text="工具调用与输出"
                      disabled={!flags.replies}
                      checked={flags.tools}
                      onChange={(tools) => setFlags({ ...flags, tools })}
                    />
                    {programs && (
                      <>
                        <Toggle
                          text="授权 QuickJS 隔离复测程序"
                          checked={flags.verifyPrograms}
                          onChange={(verifyPrograms) =>
                            setFlags({
                              ...flags,
                              verifyPrograms,
                              programs: verifyPrograms && flags.programs,
                            })
                          }
                        />
                        <Toggle
                          text="公开程序源码"
                          disabled={!flags.verifyPrograms}
                          checked={flags.programs}
                          onChange={(programs) => setFlags({ ...flags, programs })}
                        />
                      </>
                    )}
                  </div>
                  {programs && (
                    <p>
                      可选程序未授权时仅收录预测成绩。回复可能包含源码，公开回复需一并复测和公开源码。
                    </p>
                  )}
                  {(flags.prompts || flags.replies || flags.programs) && (
                    <p className="admission-warning">
                      附件可能包含个人信息、私有素材或代码，请在预览中逐项检查。
                    </p>
                  )}
                </section>
                <div className="admission-actions">
                  {chosen.length > 500 && (
                    <p className="admission-warning">每次最多收录 500 条，请分批选择。</p>
                  )}
                  <span>
                    已选 {chosen.length} 条 · {profiles.length} 个配置
                  </span>
                  <button
                    className="primary"
                    disabled={!complete || !!busy}
                    onClick={() => void prepare()}
                  >
                    <FileSearch size={16} />
                    {busy || '复判并预览'}
                  </button>
                </div>
              </>
            )}
            {!!data.publications.length && (
              <details>
                <summary>收录历史 · {data.publications.length} 次</summary>
                {data.publications.map((m) => (
                  <p key={m.id}>
                    {date(m.created)} · {m.count} 条 · {m.id}
                  </p>
                ))}
              </details>
            )}
          </>
        ) : (
          busy && <p role="status">{busy}</p>
        )}
      </div>
    </div>
  )
}
