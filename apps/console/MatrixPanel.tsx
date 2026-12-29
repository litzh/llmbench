import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  ClipboardCheck,
  FlaskConical,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  SlidersHorizontal,
} from 'lucide-react'
import { DEFAULT_BATCH_RETRIES } from '@llmbench/experiments'
import { harnessTiers, type HarnessConfig, presetForTier } from 'web-harness'
import type { QuestionCatalog, QuestionSet } from '@llmbench/questions'
import type { ConnectedModel } from '@llmbench/local/connections'
import type {
  Job,
  MatrixPlan,
  MatrixSettings,
  Preview,
  SavedPlan,
  TaskView,
} from '@llmbench/local/matrix-plan'
import ConnectionPanel from './ConnectionPanel'
import './matrix.css'

type Call = <T>(action: string, payload?: unknown) => Promise<T>
export type Actions = { call: Call; run: (fn: () => Promise<void>) => void }
type Props = {
  page: 'matrix' | 'connections'
  call: Call
  openRun: (id: string) => void
  selected: string[]
  offline: {
    id: string
    title: string
    mode: string
    done: number
    total: number
    status: string
  }[]
}
type Library = {
  catalog: QuestionCatalog
  sets: QuestionSet[]
  models: ConnectedModel[]
  presets: { id: string; name: string; config: HarnessConfig }[]
  plans: SavedPlan[]
  settings: MatrixSettings
}
const flip = (list: string[], id: string) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
const states = {
  paused: '已暂停',
  running: '执行中',
  completed: '已结束',
  stopped: '已停止',
  queued: '排队中',
  done: '已交卷',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
  ready: '待运行',
  aborted: '已停止',
}

function Task({
  task: t,
  openRun,
  control,
}: {
  task: TaskView
  openRun: Props['openRun']
  control: (command: string) => void
}) {
  const [filter, setFilter] = useState('')
  const [show, setShow] = useState(50)
  const count = (state: Job['state']) => t.jobs.filter((j) => j.state === state).length
  const done = count('done')
  const failed = count('failed') + count('interrupted') + count('cancelled')
  const running = count('running')
  const queued = count('queued')
  const held = t.jobs.filter((j) => j.state === 'queued' && (j.held || t.state === 'paused')).length
  const filtered = t.jobs.filter((j) => !filter || j.state === filter)
  const runs = new Map(t.runs.map((r) => [r.id, r]))
  return (
    <div className="mx-box">
      <div className="mx-between">
        <h3>
          {t.title}
          <small>{states[t.state]}</small>
        </h3>
        <div className="mx-row">
          {t.runs.length > 1 && <small>操作范围为全部 {t.runs.length} 个批次</small>}
          {t.state === 'running' && (
            <button onClick={() => control('pause')}>
              <Pause size={14} />
              暂停
            </button>
          )}
          {t.state === 'paused' && queued > 0 && (
            <button disabled={!!running} onClick={() => control('resume')}>
              <Play size={14} />
              继续排队
            </button>
          )}
          {['running', 'paused'].includes(t.state) && (
            <button
              onClick={() => {
                if (confirm('中止正在执行的请求并取消排队任务？')) control('stop')
              }}
            >
              <Square size={14} />
              中止
            </button>
          )}
          {t.state !== 'running' && failed > 0 && (
            <button
              disabled={!!running}
              onClick={() => {
                if (confirm('将重试失败、中断和已取消的任务，并继续队列。此操作可能再次收费。'))
                  control('retry')
              }}
            >
              <RotateCcw size={14} />
              重试 {failed} 项
            </button>
          )}
        </div>
      </div>
      <div
        className="mx-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuenow={done + failed}
        aria-valuemax={t.jobs.length}
      >
        <i style={{ width: (done / t.jobs.length) * 100 + '%' }} />
        <i style={{ width: (failed / t.jobs.length) * 100 + '%' }} />
      </div>
      <div className="mx-between">
        <strong>
          {done} / {t.jobs.length} 已交卷
        </strong>
        <p>
          {running} 执行中 · {queued - held} 排队{held ? ' · ' + held + ' 暂停' : ''} · {failed}{' '}
          未完成
        </p>
      </div>
      <p>
        {new Date(t.created).toLocaleString()} · {t.requests} 请求 · {t.input.toLocaleString()} 输入
        / {t.output.toLocaleString()} 输出 Token · 估算金额{' '}
        {t.amount === null ? '—' : Number(t.amount.toFixed(6))}
      </p>
      {t.reason && <p className="mx-warn">{t.reason}</p>}
      <details>
        <summary>批次和作答详情 · {t.runs.length} 个批次</summary>
        <div className="mx-row">
          {t.runs.map((r) => (
            <button key={r.id} onClick={() => openRun(r.id)}>
              {r.title} · {states[r.state as keyof typeof states]} <ArrowUpRight size={14} />
            </button>
          ))}
        </div>
        <div className="mx-row">
          <select
            aria-label="按作答状态筛选"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">全部状态</option>
            {(['queued', 'running', 'done', 'failed', 'interrupted', 'cancelled'] as const).map(
              (key) => (
                <option value={key} key={key}>
                  {states[key]}
                </option>
              ),
            )}
          </select>
          <p>{filtered.length} 项</p>
        </div>
        {filtered.slice(0, show).map((j) => (
          <div className="mx-item" key={j.id}>
            <div className="mx-between">
              <strong>
                {j.questionId} · {runs.get(j.runId)?.title}
              </strong>
              <span>
                {j.state === 'queued' && (j.held || t.state === 'paused')
                  ? '已暂停'
                  : states[j.state]}{' '}
                · {j.attempts.length} 次作答 · 限流等待 {j.wait} ms
              </span>
            </div>
            {j.reason && (
              <p>
                {j.reason}
                {j.nextAt ? ' · ' + new Date(j.nextAt).toLocaleTimeString() + ' 后重试' : ''}
              </p>
            )}
            {j.uncertain && <p className="mx-warn">请求可能已计费，请核对服务商用量。</p>}
          </div>
        ))}
        {show < filtered.length && <button onClick={() => setShow(show + 50)}>再看 50 项</button>}
      </details>
    </div>
  )
}

function Scheduler({
  initial,
  save,
}: {
  initial: MatrixSettings
  save: (s: MatrixSettings) => void
}) {
  const [s, set] = useState(initial)
  return (
    <details className="mx-box">
      <summary>
        <SlidersHorizontal size={15} /> 调度设置 · 全局并发 {initial.concurrency} ·{' '}
        {initial.rpm || '不限'} RPM
      </summary>
      <div className="mx-grid">
        <label>
          全局并发
          <input
            type="number"
            min={1}
            max={32}
            value={s.concurrency}
            onChange={(e) => set({ ...s, concurrency: Number(e.target.value) })}
          />
        </label>
        <label>
          每分钟请求数 · 0 不限
          <input
            type="number"
            min={0}
            max={6000}
            value={s.rpm}
            onChange={(e) => set({ ...s, rpm: Number(e.target.value) })}
          />
        </label>
      </div>
      <label>
        <input
          type="checkbox"
          checked={s.autoResume}
          onChange={(e) => set({ ...s, autoResume: e.target.checked })}
        />
        重启服务后继续排队任务，可能自动产生费用
      </label>
      <p>中断的作答始终需要手动重试。并发和请求限制与自由对话、连接探测共用。</p>
      <button onClick={() => save(s)}>保存调度设置</button>
    </details>
  )
}

const initialPlan = (selected: string[]): MatrixPlan => ({
  title: '通用答题',
  questions: selected,
  entries: [],
  repeat: 1,
  order: 'round',
  seed: 42,
  missing: false,
  retries: DEFAULT_BATCH_RETRIES,
  caps: {},
})
function Builder({
  lib,
  call,
  run,
  selected,
  refresh,
  started,
}: {
  lib: Library
  selected: string[]
  refresh: () => Promise<void>
  started: () => Promise<void>
} & Actions) {
  const [plan, update] = useState(() => initialPlan(selected))
  const [check, setCheck] = useState<Preview>()
  const [models, setModels] = useState<string[]>([])
  const [configs, setConfigs] = useState(['L4'])
  const [prompt, setPrompt] = useState('')
  const [filter, setFilter] = useState('')
  function patch(delta: Partial<MatrixPlan>) {
    setCheck(undefined)
    update({ ...plan, ...delta })
  }
  const presets = [
    ...harnessTiers.map((tier) => ({ name: tier, id: tier, config: presetForTier(tier) })),
    ...lib.presets,
  ]
  const questions = lib.catalog.questions.filter((q) =>
    (q.id + q.title + q.tags.join(' ')).toLowerCase().includes(filter.trim().toLowerCase()),
  )
  function add() {
    const entries = [...plan.entries]
    for (const model of lib.models.filter((m) => models.includes(m.id)))
      for (const preset of presets.filter((p) => configs.includes(p.id))) {
        entries.push({
          name: model.name + ' · ' + preset.name,
          modelId: model.id,
          config: preset.config,
          systemPrompt: prompt,
        })
      }
    patch({ entries })
    setModels([])
  }
  const valid = plan.entries.length > 0 && plan.questions.length > 0 && !!plan.title.trim()
  const total = plan.entries.length * plan.questions.length * plan.repeat
  const caps = {
    requests: '请求次数',
    tokens: 'Token 总量',
    amount: '估算金额',
    seconds: '实验时限（秒）',
    failures: '连续失败次数',
  }
  return (
    <>
      {lib.plans.length > 0 && (
        <details className="mx-box">
          <summary>已保存的方案 · {lib.plans.length}</summary>
          {lib.plans.map(({ id, plan: p }) => (
            <div key={id} className="mx-between">
              <strong>
                {p.title} · {p.questions.length} 题 × {p.entries.length} 组合 × {p.repeat} 次
              </strong>
              <div className="mx-row">
                <button
                  onClick={() => {
                    update(p)
                    setCheck(undefined)
                  }}
                >
                  载入方案
                </button>
                <button
                  onClick={() => {
                    if (confirm('移除已保存的方案？'))
                      run(async () => {
                        await call('removePlan', { id })
                        await refresh()
                      })
                  }}
                >
                  移除
                </button>
              </div>
            </div>
          ))}
        </details>
      )}
      <div className="mx-box">
        <label>
          实验名称
          <input
            aria-label="实验名称"
            value={plan.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>
        <div className="mx-between">
          <h3>选择题目 · 已选 {plan.questions.length} 题</h3>
          <div className="mx-row">
            <button onClick={() => patch({ questions: questions.map((q) => q.id) })}>
              全选当前结果
            </button>
            <button onClick={() => patch({ questions: [] })}>清空</button>
          </div>
        </div>
        <div className="mx-row">
          <input
            placeholder="题号、名称或标签"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {[...lib.catalog.sets, ...lib.sets].map((s) => (
            <button key={s.id} onClick={() => patch({ questions: s.questions })}>
              {s.title}
            </button>
          ))}
        </div>
        <div className="mx-grid mx-choices">
          {questions.map((q) => (
            <label key={q.id}>
              <input
                type="checkbox"
                checked={plan.questions.includes(q.id)}
                onChange={() => patch({ questions: flip(plan.questions, q.id) })}
              />
              {q.id} · {q.title}
            </label>
          ))}
        </div>
      </div>
      <div className="mx-box">
        <h3>添加模型与配置</h3>
        <p>勾选模型和配置后点击添加。可分多次添加，以指定不同的组合和系统提示词。</p>
        {!lib.models.length && <p className="mx-warn">请先在「模型连接」中新增模型。</p>}
        <div className="mx-grid mx-choices">
          {lib.models.map((m) => (
            <label key={m.id}>
              <input
                type="checkbox"
                checked={models.includes(m.id)}
                onChange={() => setModels(flip(models, m.id))}
              />
              {m.name}
              {!m.ready && ' · 连接未就绪'}
            </label>
          ))}
        </div>
        <div className="mx-row">
          {presets.map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={configs.includes(p.id)}
                onChange={() => setConfigs(flip(configs, p.id))}
              />
              {p.name}
            </label>
          ))}
        </div>
        <label>
          本次添加的系统提示词
          <textarea
            value={prompt}
            rows={2}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="可选，留空沿用 Harness 默认行为"
          />
        </label>
        <div className="mx-row">
          <button disabled={!models.length || !configs.length} onClick={add}>
            <Plus size={15} />
            添加 {configs.length * models.length} 个组合
          </button>
        </div>
        {plan.entries.map((p, i) => (
          <div key={i} className="mx-between mx-item">
            <div>
              <strong>{p.name}</strong>
              <p>
                {p.config.limits.maxTurns} 轮 · {p.config.limits.timeoutSeconds} 秒 ·{' '}
                {p.systemPrompt || '默认提示词'}
              </p>
            </div>
            <button onClick={() => patch({ entries: plan.entries.filter((_, k) => k !== i) })}>
              移除
            </button>
          </div>
        ))}
      </div>
      <div className="mx-box">
        <h3>执行与预算</h3>
        <div className="mx-grid">
          <label>
            独立重复次数
            <input
              type="number"
              min={1}
              max={50}
              value={plan.repeat}
              onChange={(e) => patch({ repeat: Number(e.target.value) })}
            />
          </label>
          <label>
            执行顺序
            <select
              value={plan.order}
              onChange={(e) => patch({ order: e.target.value as MatrixPlan['order'] })}
            >
              <option value="round">按题目轮换</option>
              <option value="config">配置优先</option>
              <option value="shuffle">固定种子打乱</option>
            </select>
          </label>
          {plan.order === 'shuffle' && (
            <label>
              随机种子
              <input
                type="number"
                value={plan.seed}
                onChange={(e) => patch({ seed: Number(e.target.value) })}
              />
            </label>
          )}
          <label>
            临时错误自动重试次数
            <input
              type="number"
              min={0}
              max={5}
              value={plan.retries}
              onChange={(e) => patch({ retries: Number(e.target.value) })}
            />
          </label>
        </div>
        <label>
          <input
            type="checkbox"
            checked={plan.missing}
            onChange={(e) => patch({ missing: e.target.checked })}
          />
          只补足尚未达到重复次数的题目
        </label>
        <p>
          仅匹配本机托管、有效配置和版本一致且已核验的成绩。重试沿用原批次。断线后的自动重试可能重复计费。
        </p>
        <details>
          <summary>实验上限（可选）</summary>
          <div className="mx-grid">
            {Object.entries(caps).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  min={0}
                  step={key === 'amount' ? 'any' : 1}
                  placeholder="不限"
                  value={plan.caps[key as keyof typeof caps] ?? ''}
                  onChange={(e) =>
                    patch({
                      caps: {
                        ...plan.caps,
                        [key]: e.target.value ? Number(e.target.value) : undefined,
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>
          <p>用量按模型回报统计。并发时已发出的请求可能超出估算金额和 Token 上限。</p>
        </details>
        <div className="mx-between">
          <strong>
            {plan.questions.length} 题 × {plan.entries.length} 组合 × {plan.repeat} 次 = {total}{' '}
            份作答
          </strong>
          <div className="mx-row">
            <button
              disabled={!valid}
              onClick={() =>
                run(async () => {
                  await call('savePlan', plan)
                  await refresh()
                })
              }
            >
              保存方案
            </button>
            <button
              className="primary"
              disabled={!valid}
              onClick={() => run(async () => setCheck(await call<Preview>('preview', plan)))}
            >
              <ClipboardCheck size={15} />
              预检
            </button>
          </div>
        </div>
        {check &&
          (check.errors.length ? (
            <div role="alert" className="mx-error">
              {check.errors.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          ) : (
            <div className="mx-box">
              <h3>
                预检通过 · {check.runs} 个批次，{check.count} 份作答，已覆盖 {check.skipped} 份
              </h3>
              <p>
                含自动重试最多 {Math.min(plan.caps.requests ?? Infinity, check.requests)}{' '}
                次模型请求，可能产生费用。关闭页面后仍在本地服务执行。
              </p>
              <details>
                <summary>预计调度顺序 · 前 {check.sequence.length} 项</summary>
                {check.sequence.map((name, i) => (
                  <p key={i}>
                    {i + 1}. {name}
                  </p>
                ))}
              </details>
              <button
                className="primary"
                disabled={!check.count}
                onClick={() =>
                  run(async () => {
                    await call('start', { plan, stamp: check.stamp })
                    await started()
                  })
                }
              >
                <Play size={14} />
                确认并启动实验
              </button>
            </div>
          ))}
      </div>
    </>
  )
}

function Tasks({
  call,
  run,
  openRun,
  selected,
  offline,
}: Actions & Pick<Props, 'openRun' | 'selected' | 'offline'>) {
  const [lib, setLib] = useState<Library>()
  const [tasks, setTasks] = useState<TaskView[]>([])
  const [create, setCreate] = useState(selected.length > 0)
  const refresh = async () => setLib(await call<Library>('catalog'))
  const reload = async () => setTasks(await call<TaskView[]>('tasks'))
  useEffect(() => {
    run(async () => {
      await Promise.all([refresh(), reload()])
    })
  }, [])
  useEffect(() => {
    if (
      create ||
      !tasks.some((t) => t.state === 'running' || t.jobs.some((j) => j.state === 'running'))
    )
      return
    const timer = setTimeout(() => {
      void reload().catch(() => run(reload))
    }, 1000)
    return () => clearTimeout(timer)
  }, [create, tasks])
  if (!lib) return null
  return (
    <>
      <div className="mx-between">
        <p>
          {create
            ? '模型、配置和题目均可独立组合。预检不会发起模型请求。'
            : '离开页面后，测试继续在本地服务执行。'}
        </p>
        <button
          className={create ? '' : 'primary'}
          onClick={() => {
            setCreate(!create)
            run(reload)
          }}
        >
          {!create && <Plus size={15} />}
          {create ? '返回任务列表' : '新建实验'}
        </button>
      </div>
      {create ? (
        <Builder
          lib={lib}
          call={call}
          run={run}
          selected={selected}
          refresh={refresh}
          started={async () => {
            setCreate(false)
            await reload()
          }}
        />
      ) : (
        <>
          <Scheduler
            initial={lib.settings}
            save={(s) =>
              run(async () => {
                await call('settings', s)
                await refresh()
              })
            }
          />
          {!!offline.length && (
            <details
              className="mx-box"
              open={offline.some((r) => r.status === '等待输入' || r.status === '运行中')}
            >
              <summary>手动与离线批次 · {offline.length}</summary>
              {offline.map((item) => (
                <div className="mx-between" key={item.id}>
                  <span>
                    {item.mode} · {item.title} · {item.done}/{item.total} · {item.status}
                  </span>
                  <button onClick={() => openRun(item.id)}>打开批次</button>
                </div>
              ))}
            </details>
          )}
          {!tasks.length && !offline.length && (
            <div className="mx-box">
              <h3>
                <FlaskConical size={18} />
                暂无测试任务
              </h3>
              <p>可以从题库选择题目，或直接新建实验，对比多个模型和 Harness 配置。</p>
            </div>
          )}
          {tasks.map((t) => (
            <Task
              key={t.id}
              task={t}
              openRun={openRun}
              control={(command) =>
                run(async () => {
                  await call('control', { id: t.id, command })
                  await reload()
                })
              }
            />
          ))}
        </>
      )}
    </>
  )
}

export default function MatrixPanel({ page, call, openRun, selected, offline }: Props) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const run = (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    void fn()
      .catch((e) => setError(e instanceof Error ? e.message : '操作失败'))
      .finally(() => setBusy(false))
  }
  return (
    <div className="mx-scroll">
      <div className="mx-wrap">
        {error && (
          <div role="alert" className="mx-error">
            {error}
          </div>
        )}
        <fieldset disabled={busy} aria-busy={busy}>
          {page === 'connections' ? (
            <ConnectionPanel call={call} run={run} />
          ) : (
            <Tasks call={call} run={run} openRun={openRun} selected={selected} offline={offline} />
          )}
        </fieldset>
      </div>
    </div>
  )
}
