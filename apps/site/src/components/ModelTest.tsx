import {
  inputNames,
  modes,
  spatialPlan,
  taskOptions,
  spatialTitle,
  type SpatialBanks,
  type InputMode,
  type SpatialJob,
} from '../lib/spatial'
import { useEffect, useEffectEvent, useRef, useState, type SubmitEvent } from 'react'
import {
  Check,
  KeyRound,
  LoaderCircle,
  Play,
  Radio,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { ensure, sha } from '@llmbench/common'
import { type ApiProtocol, type Options, RequestError } from '@llmbench/model'
import { isSameAuthor } from '@llmbench/blackbox/puzzles'
import {
  connection,
  defaults,
  modelOptions,
  profiles,
  profileStorage,
  writeProfiles,
  type Profile,
} from '@llmbench/workbench-ui/connections'
import { probe } from '../lib/probe'
import type { Benchmark } from '../lib/data'
import { useModelLabels } from '../lib/model'
import type { Live } from '../lib/local'
import { StructureSelection } from './StructureSelection'
import { Dialog } from './ui'
import './model-test.css'

const apiMeta: Record<
  ApiProtocol,
  { label: string; placeholder: string; footer: string; thinkingLabel?: string }
> = {
  'openai-chat': {
    label: 'OpenAI Chat Completions',
    placeholder: 'https://api.openai.com/v1',
    footer: '浏览器直连 Chat Completions，需允许跨域请求，可能产生费用。',
    thinkingLabel: '思考模式 · 部分网关支持',
  },
  'openai-responses': {
    label: 'OpenAI Responses',
    placeholder: 'https://api.openai.com/v1',
    footer: '浏览器直连 OpenAI Responses，需允许跨域请求，可能产生费用。',
  },
  gemini: {
    label: 'Google Gemini',
    placeholder: 'https://generativelanguage.googleapis.com/v1beta',
    footer: '浏览器直连 Gemini API（x-goog-api-key 请求头），需允许跨域请求，可能产生费用。',
    thinkingLabel: '思考模式 · 未填档位时生效',
  },
  anthropic: {
    label: 'Anthropic Messages',
    placeholder: 'https://api.anthropic.com/v1',
    footer: '浏览器直连 Anthropic Messages（自动附带浏览器直连头），需允许跨域请求，可能产生费用。',
    thinkingLabel: '思考模式 · Anthropic',
  },
}

export function useModelTestLink(enabled: boolean, open: () => void) {
  const launch = useEffectEvent(open)
  useEffect(() => {
    if (!enabled) return
    function fromLink() {
      if (location.hash !== '#test') return
      window.history.replaceState(null, '', location.pathname + location.search)
      launch()
    }
    fromLink()
    window.addEventListener('hashchange', fromLink)
    return () => window.removeEventListener('hashchange', fromLink)
  }, [enabled])
}

interface Scope {
  id: string
  label: string
  ids: string[]
  requests?: number
}
export type TestConfig = ReturnType<typeof connection> & {
  name: string
  scope: Scope
  jobs?: SpatialJob[]
}
interface Props {
  b: Benchmark
  scopes: Scope[]
  initialScope: string
  spatial?: SpatialBanks
  authors?: Record<string, string>
  requestsFor?: (ids: string[]) => number
  resume?: Live
  close: () => void
  run: (config: TestConfig) => void | Promise<void>
}

export default function ModelTest({
  b,
  scopes,
  initialScope,
  spatial,
  authors,
  requestsFor,
  resume,
  close,
  run,
}: Props) {
  const { modelLabel, localLabels } = useModelLabels()
  const old = resume?.experiment
  const blackbox = b.scoring === 'blackbox'
  const maze = b.scoring === 'switchmaze'
  const [saved, setSaved] = useState(profiles)
  const [selected, select] = useState('')
  const [label, setLabel] = useState('')
  const [confirmDelete, confirm] = useState(false)
  const [base, address] = useState('')
  const [key, secret] = useState('')
  const [remember, rememberKey] = useState(false)
  const [o, set] = useState<Options>(old?.config ?? defaults)
  const [name, title] = useState(resume ? localLabels(resume).title : '')
  const [scopeId, choose] = useState(initialScope)
  const [picked, setPicked] = useState<string[]>([])
  const [skipAuthored, setSkipAuthored] = useState(true)
  const [testing, test] = useState(false)
  const [starting, start] = useState(false)
  const [message, show] = useState('')
  const [error, fail] = useState('')
  const abort = useRef<AbortController | null>(null)
  const preset = saved.find((p) => p.name === selected)
  const scope = scopes.find((s) => s.id === scopeId) ?? scopes[0]
  const authoredIds =
    !old && authors && o.model.trim()
      ? scope.ids.filter((id) => isSameAuthor(authors[id], o.model))
      : []
  const filteredIds = picked.length
    ? picked
    : authoredIds.length && skipAuthored
      ? scope.ids.filter((id) => !authoredIds.includes(id))
      : scope.ids
  const effectiveScope: Scope =
    filteredIds === scope.ids
      ? scope
      : {
          ...scope,
          ids: filteredIds,
          requests: requestsFor?.(filteredIds),
        }
  const initialCondition = spatial?.conditions.get(scopes[0].ids[0])
  const [inputs, setInputs] = useState<InputMode[]>([initialCondition?.mode ?? 'original'])
  const [task, setTask] = useState(initialCondition?.task ?? 'combined')
  const plan = spatial && !old ? spatialPlan(spatial, effectiveScope.ids, inputs, task) : undefined
  const count = (plan?.count ?? effectiveScope.ids.length) - (old?.predictions.length ?? 0)
  const incomplete = !!plan && (!count || !plan.complete)
  const checkpoint = o.protocol === 'checkpoint'
  const requests = effectiveScope.requests ?? count * (checkpoint ? 9 : 1) * (1 + (o.retries ?? 0))
  const disabled = starting || testing

  function resetNotice() {
    confirm(false)
    fail('')
    show('')
  }
  function change(update: Partial<Options>) {
    set((prev) => ({ ...prev, ...update }))
    resetNotice()
  }
  function presetTitle({ name, base, options }: Profile) {
    const host = URL.parse(base)?.host
    const thinking = options.thinking === 'default' ? '' : options.thinking
    const previous = [host, options.model, options.effort, thinking].filter(Boolean).join(' · ')
    return host && name === previous
      ? [host, modelLabel(options), thinking].filter(Boolean).join(' · ')
      : name
  }
  function load(p?: Profile) {
    resetNotice()
    select(p?.name ?? '')
    setLabel(p ? presetTitle(p) : '')
    address(p?.base ?? '')
    secret(p?.apiKey ?? '')
    rememberKey(!!p?.apiKey)
    if (!old) change(p?.options ?? modelOptions(defaults))
  }
  useEffect(() => {
    // An update in another tab must not cause this tab to write back a forgotten key.
    function sync(e: StorageEvent) {
      if (e.key !== profileStorage && e.key !== null) return
      setSaved(profiles())
      load()
      show('其他页面已修改本地预设，请重新选择连接。')
    }
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('storage', sync)
      abort.current?.abort()
    }
  }, [])

  function persist(next: Profile[]) {
    writeProfiles(next)
    setSaved(next)
    resetNotice()
  }
  function save() {
    resetNotice()
    try {
      const { url, base: raw, options } = connection(base, key, o, [label, name], remember)
      const presetName =
        label.trim() ||
        [
          new URL(url).host,
          modelLabel(options),
          options.thinking === 'default' ? '' : options.thinking,
        ]
          .filter(Boolean)
          .join(' · ')
      ensure(!remember || key, '请先填写要保存的 API Key')
      ensure(
        !saved.some(
          (p) => p.name !== selected && (p.name === presetName || presetTitle(p) === presetName),
        ),
        '已有同名预设，请换一个名称或选择原预设更新。',
      )
      const profile: Profile = {
        name: presetName,
        base: raw,
        options: modelOptions(options),
        ...(remember ? { apiKey: key } : {}),
      }
      persist([profile, ...saved.filter((p) => p.name !== selected)])
      select(presetName)
      setLabel(presetName)
      show(remember ? '预设和密钥已保存在此浏览器。' : '已保存预设，未保存密钥。')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  function toggleRemember(checked: boolean) {
    resetNotice()
    try {
      if (!checked && preset?.apiKey) {
        persist(saved.map((p) => (p === preset ? { ...p, apiKey: undefined } : p)))
        show('已移除本机保存的密钥，本次仍可使用。')
      }
      rememberKey(checked)
    } catch (e) {
      fail((e as Error).message)
    }
  }
  function remove() {
    if (!confirmDelete) {
      confirm(true)
      return
    }
    try {
      persist(saved.filter((p) => p.name !== selected))
      load()
      show('已删除该预设及其保存的密钥。')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  async function config() {
    const c = connection(base, key, o, [label, name])
    if (maze)
      ensure(
        c.options.protocol === 'strict' && c.options.retries === 0,
        'Switch Maze 仅支持 Strict 单轮作答，无法沿用此配置。请新建试验。',
      )
    if (old) ensure((await sha(c.url)) === old.endpointHash, '续跑请使用原服务地址')
    return c
  }
  async function check() {
    resetNotice()
    test(true)
    const controller = new AbortController()
    abort.current = controller
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
    try {
      const c = await config()
      const textOnly = plan
        ? plan.jobs.every((j) => j.mode === 'dsl')
        : b.suites.some(
            (s) => s.modality === 'dsl' && effectiveScope.ids.every((id) => s.ids.includes(id)),
          )
      show(await probe(c.url, c.key, c.options, blackbox, signal, maze || textOnly))
    } catch (e) {
      fail(
        signal.aborted
          ? '连接检测超时，请重试。'
          : e instanceof RequestError
            ? e.message + '，请核对密钥、模型及参数。'
            : e instanceof TypeError || e instanceof SyntaxError
              ? '检测失败，请检查服务地址、跨域权限和接口格式。'
              : (e as Error).message,
      )
    } finally {
      abort.current = null
      test(false)
    }
  }
  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    if (disabled || incomplete) return
    resetNotice()
    start(true)
    try {
      ensure(
        effectiveScope.ids.length > 0,
        '当前范围内全部题目均由该模型命题，请调整范围或取消跳过',
      )
      const experimentName =
        resume && name === localLabels(resume).title ? resume.name : name.trim()
      await run({
        ...(await config()),
        name: experimentName,
        scope: effectiveScope,
        jobs: plan?.jobs,
      })
    } catch (e) {
      fail((e as Error).message)
    } finally {
      start(false)
    }
  }
  const numberField = (
    text: string,
    prop:
      | 'timeout'
      | 'concurrency'
      | 'retries'
      | 'rpm'
      | 'temperature'
      | 'maxTokens'
      | 'inputPrice'
      | 'outputPrice',
    min: number,
    max: number,
    optional = false,
  ) => (
    <label>
      {text}
      <input
        type="number"
        min={min}
        max={max}
        step={optional ? 'any' : 1}
        required={!optional}
        placeholder={optional ? '默认' : undefined}
        value={o[prop] ?? ''}
        onChange={(e) => change({ [prop]: e.target.value === '' ? undefined : +e.target.value })}
      />
    </label>
  )

  return (
    <Dialog
      title={old ? '继续试验' : '模型测试'}
      close={() => {
        if (!starting) close()
      }}
      kind="modelDialog"
    >
      <form className="liveForm" autoComplete="off" onSubmit={submit}>
        <div className="modelColumns">
          <fieldset disabled={disabled}>
            <h3>
              <KeyRound />
              连接设置
            </h3>
            <div className="pairFields">
              <label>
                本地预设
                <select
                  value={selected}
                  onChange={(e) => load(saved.find((p) => p.name === e.target.value))}
                >
                  <option value="">新建连接</option>
                  {saved.map((p) => (
                    <option key={p.name} value={p.name}>
                      {presetTitle(p)}
                    </option>
                  ))}
                </select>
              </label>
              {!old && (
                <label>
                  预设名称
                  <input
                    value={label}
                    maxLength={200}
                    placeholder="留空自动命名"
                    onChange={(e) => {
                      setLabel(e.target.value)
                      resetNotice()
                    }}
                  />
                </label>
              )}
            </div>
            <label>
              接口协议
              <select
                disabled={!!old}
                value={o.api}
                onChange={(e) => {
                  const api = e.target.value as ApiProtocol
                  change({
                    api,
                    ...(api === 'openai-responses' && o.thinking !== 'default'
                      ? { thinking: 'default' }
                      : {}),
                  })
                }}
              >
                {(Object.keys(apiMeta) as ApiProtocol[]).map((id) => (
                  <option key={id} value={id}>
                    {apiMeta[id].label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              服务地址
              <input
                type="url"
                required
                placeholder={apiMeta[o.api].placeholder}
                value={base}
                onChange={(e) => {
                  address(e.target.value)
                  secret('')
                  rememberKey(false)
                  resetNotice()
                }}
              />
            </label>
            <div className="keyField">
              <label>
                API Key
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="仅本机服务可留空"
                  value={key}
                  onChange={(e) => {
                    secret(e.target.value)
                    resetNotice()
                  }}
                />
              </label>
              {!old && (
                <>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => toggleRemember(e.target.checked)}
                    />
                    在此浏览器记住密钥
                  </label>
                  {remember && (
                    <small className="keyWarning">
                      {preset?.apiKey && preset.apiKey === key
                        ? '密钥已明文保存在本机，取消勾选会立即移除。'
                        : '点击保存或更新预设后，密钥将以明文保存在本机。同源网页脚本可读取，请勿在共享设备使用。'}
                    </small>
                  )}
                </>
              )}
            </div>
            <div className="pairFields modelFields">
              <label>
                模型 ID
                <input
                  disabled={!!old}
                  required
                  value={o.model}
                  placeholder="服务商的模型 ID"
                  onChange={(e) => change({ model: e.target.value })}
                />
              </label>
              <label>
                思考档位
                <input
                  disabled={!!old}
                  list="efforts"
                  value={o.effort}
                  placeholder="默认"
                  onChange={(e) => change({ effort: e.target.value })}
                />
                <datalist id="efforts">
                  {['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </datalist>
              </label>
            </div>
            <div className="actions modelControls">
              {!old && (
                <button type="button" onClick={save}>
                  <Save />
                  {preset ? '更新预设' : '保存预设'}
                </button>
              )}
              <button type="button" onClick={check}>
                {testing ? <LoaderCircle className="probing" /> : <Radio />}
                {testing ? '检测中…' : '检测连接'}
              </button>
              {!old && preset && (
                <button
                  type="button"
                  className={confirmDelete ? 'danger compact' : 'square ghost'}
                  title="删除预设"
                  aria-label={confirmDelete ? '确认删除预设' : '删除预设'}
                  onClick={remove}
                >
                  {confirmDelete ? '确认删除' : <Trash2 />}
                </button>
              )}
            </div>
            <small className="probeInfo">
              检测会发送{blackbox || checkpoint ? ' 1～2 次请求' : ' 1 次请求'}，可能产生费用。
            </small>
            {message && (
              <p role="status">
                <Check />
                {message}
              </p>
            )}
          </fieldset>
          <fieldset disabled={disabled || !!old}>
            <div className="row">
              <h3>
                <SlidersHorizontal />
                测试设置
              </h3>
              <span className="pill teal">{spatial ? spatialTitle : b.title}</span>
            </div>
            <label>
              测试范围
              <select
                value={scope.id}
                onChange={(e) => {
                  choose(e.target.value)
                  resetNotice()
                }}
              >
                {scopes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            {spatial && plan && (
              <StructureSelection
                bank={spatial}
                scope={scope.ids}
                picked={picked}
                change={(ids) => {
                  setPicked(ids)
                  resetNotice()
                }}
              />
            )}
            {plan && (
              <div className="spatial-inputs" role="group" aria-label="输入形式">
                <label>
                  作答方式
                  <select
                    aria-label="作答方式"
                    value={task}
                    onChange={(e) => {
                      setTask(e.target.value as typeof task)
                      resetNotice()
                    }}
                  >
                    {taskOptions.map(([id, title]) => (
                      <option key={id} value={id}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  {task === 'combined'
                    ? '每个结构一次提交方块数、直角拐点数和辨识选项。'
                    : '每个结构只发送所选问题及所需视图。'}
                </small>
                <b>输入形式</b>
                <div>
                  {modes.map((mode) => (
                    <label key={mode} className="check">
                      <input
                        type="checkbox"
                        checked={inputs.includes(mode)}
                        onChange={(e) => {
                          setInputs(
                            e.target.checked ? [...inputs, mode] : inputs.filter((x) => x !== mode),
                          )
                          resetNotice()
                        }}
                      />
                      {inputNames[mode]}
                    </label>
                  ))}
                </div>
                <small>
                  {plan.supported < effectiveScope.ids.length
                    ? '所选结构中只有 ' + plan.supported + ' 题支持此问，请调整作答方式或范围。'
                    : !inputs.length
                      ? '请选择输入形式。'
                      : plan.jobs.length > 1
                        ? '按输入形式依次执行，分别保存 ' + plan.jobs.length + ' 份成绩。'
                        : '同一结构在各输入形式下使用相同选项顺序。'}
                </small>
              </div>
            )}
            {authoredIds.length > 0 && (
              <div className="authorWarning" role="note">
                <span>
                  <b>不建议同模型自测：</b>当前范围包含 {authoredIds.length} 道由该模型命题的题目（
                  {authoredIds.slice(0, 6).join('、')}
                  {authoredIds.length > 6 ? ' 等' : ''}）。
                </span>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={skipAuthored}
                    onChange={(e) => {
                      setSkipAuthored(e.target.checked)
                      resetNotice()
                    }}
                  />
                  自动跳过该模型命题的题目（剩余 {filteredIds.length} 题）
                </label>
              </div>
            )}
            <div className="pairFields">
              <label>
                评测协议
                {blackbox || maze ? (
                  <input readOnly value={maze ? 'Strict' : '黑盒工具调用'} />
                ) : (
                  <select
                    value={o.protocol}
                    onChange={(e) => change({ protocol: e.target.value as Options['protocol'] })}
                  >
                    <option value="strict">Strict</option>
                    <option value="checkpoint">Checkpoint</option>
                  </select>
                )}
              </label>
              {numberField('每题限时（秒）', 'timeout', 1, 3600)}
            </div>
            <div className="pairFields">
              <label>
                试验名称
                <input
                  maxLength={60}
                  placeholder="留空自动命名"
                  value={name}
                  onChange={(e) => {
                    title(e.target.value)
                    resetNotice()
                  }}
                />
              </label>
              {blackbox ? (
                <label>
                  执行方式
                  <input value="逐题串行" readOnly />
                </label>
              ) : (
                numberField('并发数', 'concurrency', 1, 16)
              )}
            </div>
            <small className="protocolNote">
              {old
                ? '续跑沿用原试验参数和服务地址。选择预设仅填入地址和已保存的密钥。'
                : blackbox
                  ? '模型通过工具探索规律。领卷后工具关闭，同一题的多轮请求共用时限。'
                  : maze
                    ? '每题独立发送一份纯文本，禁止调用工具和编写代码。只收一行移动序列，不自动重试。'
                    : checkpoint
                      ? '每题最多 8 次查时或暂存，所有轮次共用时限。'
                      : '每题独立单轮作答，不提供工具。'}
            </small>
            <details>
              <summary>{blackbox ? '高级设置' : '高级设置与费用'}</summary>
              <div className="modelAdvanced">
                {apiMeta[o.api].thinkingLabel && (
                  <label>
                    {apiMeta[o.api].thinkingLabel}
                    <select
                      value={o.thinking}
                      onChange={(e) => change({ thinking: e.target.value as Options['thinking'] })}
                    >
                      <option value="default">不发送 thinking 参数</option>
                      <option value="enabled">
                        {o.api === 'anthropic' ? '自适应开启（adaptive）' : '开启'}
                      </option>
                      <option value="disabled">关闭</option>
                    </select>
                  </label>
                )}
                <div className="pairFields">
                  {numberField('温度', 'temperature', 0, 2, true)}
                  {numberField('输出上限 · 0 默认', 'maxTokens', 0, 1000000)}
                </div>
                {o.api === 'openai-chat' && (
                  <label>
                    输出上限字段
                    <select
                      value={o.tokenField}
                      onChange={(e) =>
                        change({ tokenField: e.target.value as Options['tokenField'] })
                      }
                    >
                      <option>max_completion_tokens</option>
                      <option>max_tokens</option>
                    </select>
                  </label>
                )}
                <div className="actions">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={o.stream}
                      onChange={(e) => change({ stream: e.target.checked })}
                    />
                    流式输出
                  </label>
                  {o.api === 'openai-chat' && (
                    <label className="check">
                      <input
                        type="checkbox"
                        disabled={!o.stream}
                        checked={o.streamUsage}
                        onChange={(e) => change({ streamUsage: e.target.checked })}
                      />
                      请求用量
                    </label>
                  )}
                </div>
                {!blackbox && (
                  <>
                    <div className="pairFields">
                      {numberField('每分钟请求数 · 0 不限', 'rpm', 0, 6000)}
                      {!maze && numberField('网络重试次数', 'retries', 0, 5)}
                    </div>
                    <div className="pairFields">
                      {numberField('每百万输入 $', 'inputPrice', 0, 100000, true)}
                      {numberField('每百万输出 $', 'outputPrice', 0, 100000, true)}
                    </div>
                  </>
                )}
              </div>
            </details>
          </fieldset>
        </div>
        <div className="modelFooter">
          {error && <p role="alert">{error}</p>}
          <div className="row">
            <div>
              <b>
                {old ? '剩余 ' : ''}
                {count} {plan && count > effectiveScope.ids.length ? '题次' : '道题'} · 本轮最多{' '}
                {requests} 次请求
              </b>
              <small>
                {old
                  ? maze
                    ? '中断题将重新发出请求，可能重复计费。'
                    : '中断题可能重复计费，检查点中断时间计入时限。'
                  : apiMeta[o.api].footer}
              </small>
            </div>
            <button type="submit" className="primary" disabled={disabled || incomplete}>
              <Play />
              {old ? '继续运行' : '开始测试'}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  )
}
