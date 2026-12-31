import { useState, type SubmitEvent } from 'react'
import { ChevronRight, CirclePlus, History, LockKeyhole, Plus, Radio, X } from 'lucide-react'
import { structureInputs } from '@llmbench/engine/project'
import { tasks } from 'rotation/family'
import type { SessionView } from '@llmbench/local/store'
import { strudelSuite } from '@llmbench/strudel-ear/results'
import { request } from './api'
import { state, statuses, time, version } from './presentation'
import { ManageDrawer, type BenchmarkInfo, type ModelInfo } from './ManageDrawer'
import { ProjectPicker, type Setup } from './ProjectPicker'
import { SessionDetail } from './SessionDetail'

export function SessionConsole({
  setup,
  sessions,
  models,
  benchmarks,
  drawer,
  closeDrawer,
  refresh,
  reloadMeta,
  notify,
}: {
  setup: Setup
  sessions: SessionView[]
  models: ModelInfo[]
  benchmarks: BenchmarkInfo[]
  drawer: 'models' | 'benchmark' | null
  closeDrawer: () => void
  refresh: () => void
  reloadMeta: () => void
  notify: (info: string) => void
}) {
  const [selected, select] = useState('')
  const [test, setTest] = useState('')
  const params = new URLSearchParams(location.search)
  const requested = params.get('project')
  const [create, showForm] = useState(!sessions.length || !!requested)
  const [chosen, choose] = useState(requested)
  const project = setup.projects.find((p) => p.id === chosen) ?? setup.projects[0]
  const [option, setOption] = useState(() => params.get('option') || '')
  const unavailable = chosen && chosen !== project?.id
  const unknownOption =
    option &&
    !(project?.id === 'strudel-ear' && option === 'custom') &&
    !project?.options?.some((o) => o.id === option)
  const [customTracks, setCustomTracks] = useState<string[]>([])
  const [picked, pick] = useState<string[]>([])
  const [tag, setTag] = useState('')
  const current = project?.options?.find((o) => o.id === option) ?? project?.options?.[0]
  const structures = project?.options?.[0]?.structures
  const [task, mode] = (current?.id ?? '').split('-')
  const shown = structures?.filter((q) => !tag || q.tags.includes(tag)) ?? []
  const scopeIds = picked.length ? picked : shown.map((q) => q.id)
  const available = new Set(current?.structures?.map((q) => q.id))
  const unsupported = scopeIds.filter((id) => !available.has(id))
  const blocked = !!structures && (!scopeIds.length || !!unsupported.length)
  function resetScope() {
    pick([])
    setTag('')
  }
  function chooseProject(id: string) {
    resetScope()
    choose(id)
    setOption('')
    showForm(true)
  }
  const [name, setName] = useState('')
  const [model, setModel] = useState('')
  const [tool, setTool] = useState('')
  const [effort, setEffort] = useState('')

  const s = sessions.find((s) => s.id === selected) ?? sessions[0]
  const staleJudge =
    s?.project === 'judge' &&
    !!sessions.find((item) => item.id === s.targetSessionId)?.judges.find((j) => j.id === s.id)
      ?.stale
  const r = s?.reports.find((r) => r.testId === (test || s.final?.testId)) ?? s?.reports[0]
  function open(id: string) {
    select(id)
    setTest('')
  }

  async function createSession(e: SubmitEvent) {
    e.preventDefault()
    if (unavailable || unknownOption || blocked) return
    try {
      const displayName =
        name.trim() || [model.trim(), effort.trim(), tool.trim()].filter(Boolean).join(' · ')
      if (!displayName) throw Error('请填写会话名称或选择模型')
      const scope = structures
        ? current!.id + '~' + scopeIds.join(',')
        : project.id === 'strudel-ear' && option === 'custom'
          ? strudelSuite(customTracks).id
          : option
      const created = await (
        await request('', {
          name: displayName,
          project: project.id,
          option: scope,
          model: model.trim() || undefined,
          tool: tool.trim() || undefined,
          effort: effort.trim() || undefined,
        })
      ).json()
      setName('')
      setModel('')
      setTool('')
      setEffort('')
      showForm(false)
      open(created.id)
      refresh()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  return (
    <div className="shell">
      <datalist id="registered-models">
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </datalist>
      {drawer && (
        <ManageDrawer
          tab={drawer}
          models={models}
          benchmarks={benchmarks}
          close={closeDrawer}
          reloadMeta={reloadMeta}
          notify={notify}
        />
      )}
      <div className="am-grid">
        <aside>
          <section className="panel">
            <div className="am-line">
              <h2>
                <Radio />
                参测会话
              </h2>
              <button
                className="am-square"
                onClick={() => showForm(!create)}
                aria-label={create ? '取消新建' : '新建会话'}
              >
                {create ? <X /> : <Plus />}
              </button>
            </div>
            {create && (unavailable || unknownOption) && (
              <p role="alert">
                {unavailable ? '链接指定的评测项目不可用。' : '链接指定的测试范围不可用。'}
                {project && (
                  <button onClick={() => chooseProject(project.id)}>
                    使用{project.title}的默认范围
                  </button>
                )}
              </p>
            )}
            {create && project && !unavailable && !unknownOption && (
              <form className="am-form" onSubmit={createSession}>
                {setup.projects.length > 1 && (
                  <label>
                    评测项目
                    <select
                      aria-label="评测项目"
                      value={project.id}
                      onChange={(e) => chooseProject(e.target.value)}
                    >
                      {setup.projects.map((p) => (
                        <option value={p.id} key={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {structures && (
                  <>
                    <label>
                      作答方式
                      <select
                        aria-label="作答方式"
                        value={task}
                        onChange={(e) => setOption(e.target.value + '-' + mode)}
                      >
                        {Object.entries(tasks).map(([id, title]) =>
                          project.options?.some((s) => s.id === id + '-' + mode) ? (
                            <option key={id} value={id}>
                              {title}
                            </option>
                          ) : null,
                        )}
                      </select>
                    </label>
                    <label>
                      输入形式
                      <select
                        aria-label="输入形式"
                        value={mode}
                        onChange={(e) => setOption(task + '-' + e.target.value)}
                      >
                        {Object.entries(structureInputs).map(([id, title]) =>
                          project.options?.some((s) => s.id === task + '-' + id) ? (
                            <option key={id} value={id}>
                              {title}
                            </option>
                          ) : null,
                        )}
                      </select>
                    </label>
                  </>
                )}
                {!structures && !!project.options?.length && (
                  <label>
                    {project.id === 'html' ? '目标评测' : '测试范围'}
                    <select
                      aria-label="测试范围"
                      value={option || project.options[0].id}
                      onChange={(e) => {
                        resetScope()
                        setOption(e.target.value)
                      }}
                    >
                      {project.options.map((p) => (
                        <option value={p.id} key={p.id}>
                          {p.title}
                        </option>
                      ))}
                      {project.id === 'strudel-ear' && <option value="custom">自选曲目组合</option>}
                    </select>
                  </label>
                )}
                {structures && (
                  <div className="lm-track-scope" role="group" aria-label="选择结构题">
                    <label>
                      标签
                      <select value={tag} onChange={(e) => setTag(e.target.value)}>
                        <option value="">全部标签</option>
                        {[...new Set(structures.flatMap((q) => q.tags))].map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </select>
                    </label>
                    <small>
                      {picked.length
                        ? '已勾选 ' + picked.length + ' 题'
                        : '测试当前筛选的 ' + shown.length + ' 题'}
                    </small>
                    {picked.length > 0 && <small>{picked.join('、')}</small>}
                    {unsupported.length > 0 && (
                      <small role="alert">
                        {unsupported.join('、')} 不支持当前作答方式，请调整勾选或切换问题。
                      </small>
                    )}
                    {shown.length > 0 && (
                      <button
                        type="button"
                        onClick={() => pick([...new Set([...picked, ...shown.map((q) => q.id)])])}
                      >
                        全选当前 {shown.length} 题
                      </button>
                    )}
                    {shown.map((q) => (
                      <label className="lm-check" key={q.id}>
                        <input
                          type="checkbox"
                          checked={picked.includes(q.id)}
                          onChange={(e) =>
                            pick(
                              e.target.checked
                                ? [...picked, q.id]
                                : picked.filter((id) => id !== q.id),
                            )
                          }
                        />
                        {q.title}
                      </label>
                    ))}
                    {picked.length > 0 && (
                      <button type="button" onClick={() => pick([])}>
                        清空勾选
                      </button>
                    )}
                  </div>
                )}
                {project.id === 'strudel-ear' && option === 'custom' && (
                  <div className="lm-track-scope" role="group" aria-label="选择考核曲目">
                    {project.options
                      ?.filter((p) => p.id !== 'all')
                      .map((p) => (
                        <label className="lm-check" key={p.id}>
                          <input
                            type="checkbox"
                            checked={customTracks.includes(p.id)}
                            onChange={(e) => {
                              const checked = e.target.checked
                              setCustomTracks((prev) =>
                                checked ? [...prev, p.id] : prev.filter((id) => id !== p.id),
                              )
                            }}
                          />
                          {p.title}
                        </label>
                      ))}
                    <small>
                      {customTracks.length
                        ? strudelSuite(customTracks).title
                        : '请至少选择一首曲目'}
                    </small>
                  </div>
                )}
                <label>
                  参评模型（可选，便于自动收录）
                  <input
                    list="registered-models"
                    placeholder="选择或输入模型 ID"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  />
                </label>
                <div className="lm-two-col">
                  <label>
                    工具
                    <input
                      placeholder="如 Claude Code"
                      value={tool}
                      onChange={(e) => setTool(e.target.value)}
                    />
                  </label>
                  <label>
                    推理强度
                    <input
                      placeholder="如 high"
                      value={effort}
                      onChange={(e) => setEffort(e.target.value)}
                    />
                  </label>
                </div>
                <label>
                  会话名称
                  <input
                    aria-label="会话名称"
                    placeholder="留空则按模型与工具自动组合"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={80}
                  />
                </label>
                <button
                  className="am-primary"
                  disabled={blocked || (!name.trim() && !model.trim())}
                >
                  <CirclePlus />
                  创建会话
                </button>
              </form>
            )}
            <div className="am-list">
              {sessions.map((item) => (
                <button key={item.id} aria-pressed={item === s} onClick={() => open(item.id)}>
                  <b>
                    {item.name}
                    {item.project === 'judge' && <small>盲评</small>}
                    {item.project === 'blackbox-reimpl' && <small>盲写</small>}
                    {item.project === 'blackbox-selftest' && <small>自测</small>}
                    {item.published && <small className="lm-pub-tag">已收录</small>}
                  </b>
                  <span>{item.title}</span>
                  <span>
                    {state(item)} · {item.reports.length} 次测试
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          </section>
          {!!s?.reports.length && (
            <section className="panel">
              <div className="am-line">
                <h2>
                  <History />
                  测试历史
                </h2>
                <span>{s.reports.length} 个版本</span>
              </div>
              <div className="am-list">
                {s.reports.map((item) => (
                  <button
                    key={item.testId}
                    aria-pressed={item === r}
                    onClick={() => setTest(item.testId)}
                  >
                    <b>
                      {version(s, item)}
                      {' · '}
                      {item.points !== undefined
                        ? item.points + ' / ' + item.total * 3 + ' 分'
                        : (item.summary ?? statuses[item.status])}{' '}
                      {s.final?.testId === item.testId && (
                        <small>
                          <LockKeyhole />
                          冻结
                        </small>
                      )}
                    </b>
                    <span>
                      {time(item.createdAt)} · {statuses[item.status]}
                    </span>
                    <ChevronRight />
                  </button>
                ))}
              </div>
            </section>
          )}
        </aside>
        <main>
          {s ? (
            <SessionDetail
              s={s}
              r={r}
              open={open}
              staleJudge={staleJudge}
              refresh={refresh}
              reloadMeta={reloadMeta}
              notify={notify}
            />
          ) : (
            <ProjectPicker setup={setup} project={project} chooseProject={chooseProject} />
          )}
        </main>
      </div>
    </div>
  )
}
