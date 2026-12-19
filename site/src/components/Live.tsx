import { useRef, useState, useEffect, type SubmitEvent } from 'react'
import { Play, Pause, Square, Check, Download, KeyRound, ArrowRight, Save } from 'lucide-react'
import { endpoint, ensure, optionsSchema, type Options } from '../../../packages/engine/types.ts'
import { createRun } from '../../../packages/engine/runner.ts'
import { usage } from '../../../packages/engine/score.ts'
import { request, payload, RequestError, type History } from '../../../packages/engine/chat.ts'
import { benchUrl, download, pct, protocolName, sec, type Benchmark } from '../lib/data'
import type { Library, Live } from '../lib/local'
import { execute } from '../lib/live'
import { Dialog } from './ui'

const PROFILES = 'llmbench-connections-v1'
interface Profile {
  name: string
  base: string
  options: Options
}
export function profiles(): Profile[] {
  try {
    return JSON.parse(localStorage.getItem(PROFILES) ?? '[]')
  } catch {
    return []
  }
}
export function Progress({ record, running = false }: { record: Live; running?: boolean }) {
  const r = record.experiment,
    u = usage(r),
    done = r.predictions.length,
    correct = Object.values(record.scored.results).filter((g) => g.correct).length
  const [now, time] = useState(Date.now)
  useEffect(() => {
    if (running) {
      const t = setInterval(() => time(Date.now()), 500)
      return () => clearInterval(t)
    }
  }, [running])
  const fail = r.predictions.findLast((p) => p.status === 'api_error')
  return (
    <div className="liveStats">
      <div className="row">
        <h3>{record.name}</h3>
        <span className="pill teal">{protocolName[r.config.protocol]}</span>
      </div>
      <small>
        {r.config.model} · {r.config.effort || '默认档位'} · {r.config.timeout}s / 题
      </small>
      <div className="row section">
        <b>
          {done} / {r.ids.length} 题
        </b>
        <small>
          答对 {correct} 题 · {pct(correct, done)}
        </small>
      </div>
      <div className="meter">
        <div style={{ width: pct(done, r.ids.length) }} />
      </div>
      <div className="summarybox">
        <div className="row">
          请求次数<b>{u.requests}</b>
        </div>
        <div className="row">
          已计量 Token<b>{u.total_tokens?.toLocaleString() ?? '—'}</b>
        </div>
        <div className="row">
          未计量请求<b>{u.unmetered_requests}</b>
        </div>
        {u.cost_usd != null && (
          <div className="row">
            估计费用<b>{'$' + u.cost_usd.toFixed(4)}</b>
          </div>
        )}
      </div>
      {r.active.map((p) => (
        <div className="liveTask" key={p.id}>
          <div className="row">
            <b>第 {r.ids.indexOf(p.id) + 1} 题</b>
            <small>{running ? sec(Math.max(0, (now - p.started) / 1000)) : '中断'}</small>
          </div>
          <small>
            {p.attempts.length} 次请求
            {r.config.protocol === 'checkpoint' && ' · ' + p.checkpoints.length + ' 次检查点'}
          </small>
          {p.checkpoints.length > 0 && (
            <pre>{p.checkpoints.findLast((e) => e.answer)?.answer || '只查询时间'}</pre>
          )}
        </div>
      ))}
      {fail && (
        <p role="alert">
          有 {r.predictions.filter((p) => p.status === 'api_error').length} 次接口错误。{fail.error}
        </p>
      )}
    </div>
  )
}
interface Props {
  b: Benchmark
  ids?: string[]
  resume?: Live
  lib: Library
  close: () => void
}
export default function LiveSetup({ b, ids, resume, lib, close }: Props) {
  const [saved, setSaved] = useState(profiles),
    [index, choose] = useState(saved.length ? 0 : -1)
  const preset = saved[index]
  const old = resume?.experiment
  const [o, set] = useState<Options>(
    () => old?.config ?? preset?.options ?? { ...optionsSchema.parse({ model: 'new' }), model: '' },
  )
  const [base, address] = useState(preset?.base || 'https://api.openai.com/v1')
  const [key, secret] = useState(''),
    [name, title] = useState(resume?.name ?? '')
  const [scope, select] = useState(old?.suite ?? (ids ? 'selection' : b.suites.at(-1)!.id))
  const [busy, start] = useState(false),
    [testing, test] = useState(false),
    [message, show] = useState(''),
    [error, fail] = useState('')
  const [record, progress] = useState<Live>(),
    [pausing, pause] = useState(false)
  const ref = useRef<Worker | null>(null)
  const group =
    b.suites.find((s) => s.id === scope) ??
    b.suites.find((s) => ids?.length === s.ids.length && ids.every((id, i) => id === s.ids[i])) ??
    b.suites.find((s) => ids?.every((id) => s.ids.includes(id))) ??
    b.suites[0]
  const selection = old?.ids ?? (scope === 'selection' && ids ? ids : group.ids)
  const count = selection.length
  function change(update: Partial<Options>) {
    set({ ...o, ...update })
    show('')
    fail('')
  }
  function config() {
    const url = endpoint(base)
    ensure(key || ['localhost', '[::1]', '127.0.0.1'].includes(new URL(url).hostname), '请填写 API Key')
    ensure(!key || !/\s/.test(key), '密钥不能包含空格或换行')
    ensure(!key || !JSON.stringify([base, name, o]).includes(key), '密钥只可填写在 API Key 栏')
    const result = optionsSchema.safeParse(o)
    ensure(result.success, '请检查模型 ID、档位、超时和数值范围')
    return result.data
  }
  useEffect(() => {
    if (!busy) return
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [busy])
  function saveProfile() {
    try {
      const options = optionsSchema.parse(o)
      const label = [
        new URL(endpoint(base)).host,
        o.model,
        o.effort,
        o.thinking === 'default' ? '' : o.thinking,
      ]
        .filter(Boolean)
        .join(' · ')
      ensure(!key || !JSON.stringify([base, o]).includes(key), '请勿在预设中填写密钥')
      const list = [{ name: label, base, options }, ...saved.filter((p) => p.name !== label)]
      localStorage.setItem(PROFILES, JSON.stringify(list))
      setSaved(list)
      choose(0)
      fail('')
      show('预设已保存在本机，未保存密钥。')
    } catch {
      fail('请检查服务地址、模型和参数，确保密钥只在专用输入框中。')
    }
  }
  async function probe() {
    test(true)
    fail('')
    show('')
    try {
      const options = config()
      const cp = o.protocol === 'checkpoint'
      const prompt = cp ? '请先调用一次 checkpoint 暂存 OK，收到工具回复后输出 OK。' : '只回复 OK。'
      const history: History[] = []
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#089871'
      ctx.fillRect(0, 0, 64, 64)
      const image = b.scoring === 'mrbench' ? canvas.toDataURL() : undefined
      for (let i = 0; i < 2; i++) {
        const res = await request(
          endpoint(base),
          key,
          payload(options, prompt, image, history),
          AbortSignal.timeout(30000),
          { input: null, output: null },
          () => {},
          fetch,
        )
        if (res.status === 'checkpoint' && !i) {
          history.push({
            id: res.call.id,
            event: { answer: res.call.answer, elapsed_seconds: 0 },
            content: res.content,
            reasoning: res.reasoning,
          })
          continue
        }
        ensure(res.status === 'ok', '未返回正常终答')
        show(
          cp && !history.length
            ? '接口可访问。模型没有调用工具，尚未验证 Checkpoint。'
            : (image ? '图片请求已接受' : '文本请求已接受') +
                (cp ? '，工具往返成功。' : '。') +
                '思考档位是否生效取决于服务商。',
        )
        break
      }
    } catch (e) {
      fail(
        e instanceof RequestError
          ? e.message + '，请核对鉴权、模型及参数。'
          : '检测未通过，请检查地址、CORS、图片支持及工具调用。',
      )
    } finally {
      test(false)
    }
  }
  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    fail('')
    start(true)
    try {
      const options = config()
      const run = old ?? (await createRun(b, group.id, selection, options, base))
      const label =
        name.trim() ||
        [options.model, options.effort, scope === 'selection' ? '所选题目' : group.title]
          .filter(Boolean)
          .join(' · ')
      await execute(
        run,
        b,
        base,
        key,
        label,
        lib,
        (w) => {
          ref.current = w
        },
        progress,
      )
    } catch (e) {
      fail(e instanceof Error ? e.message : '实验失败')
    } finally {
      start(false)
      ref.current = null
      secret('')
    }
  }
  function dismiss() {
    if (!busy && !testing) {
      secret('')
      close()
    }
  }
  const numberField = (
    label: string,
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
      {label}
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
      title={busy ? '实验进行中' : record ? '实验记录' : old ? '继续实验' : 'API 测试'}
      close={dismiss}
      kind="drawer"
    >
      {busy || record ? (
        <div className="runPanel">
          {record ? <Progress record={record} running={busy} /> : <p>正在校验题库…</p>}
          {busy ? (
            <>
              <p>请保持页面打开。暂停后会先完成正在执行的题目。中止请求后服务商仍可能计费。</p>
              <div className="actions">
                <button
                  disabled={pausing || !record}
                  onClick={() => {
                    pause(true)
                    ref.current?.postMessage('pause')
                  }}
                >
                  <Pause />
                  {pausing ? '等待当前题结束' : '暂停派题'}
                </button>
                <button
                  className="danger"
                  disabled={!record}
                  onClick={() => ref.current?.postMessage('stop')}
                >
                  <Square />
                  停止
                </button>
              </div>
            </>
          ) : (
            record && (
              <>
                <p>
                  {record.experiment.state === 'completed'
                    ? '已完成，结果保存在当前浏览器。'
                    : '已保留进度，可从我的实验继续。'}
                </p>
                <div className="actions">
                  <a
                    className="actionLink"
                    href={import.meta.env.BASE_URL.replace(/\/?$/, '/') + 'lab/'}
                  >
                    我的实验
                  </a>
                  <button
                    onClick={() =>
                      download(record.id + '.json', JSON.stringify(record.experiment, null, 2))
                    }
                  >
                    <Download />
                    导出
                  </button>
                  {record.experiment.predictions.length > 0 && (
                    <a className="actionLink" href={benchUrl(b.id) + '?run=' + record.id}>
                      查看结果
                      <ArrowRight />
                    </a>
                  )}
                </div>
              </>
            )
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      ) : (
        <form onSubmit={submit} className="liveForm">
          <h3>
            <KeyRound />
            {b.title}
          </h3>
          <small>
            OpenAI Chat Completions
            兼容接口。密钥仅在本次会话使用，建议使用限额临时密钥。服务商需允许跨域请求。
          </small>
          <fieldset disabled={testing}>
            {!!saved.length && (
              <div className="actions">
                <select
                  aria-label="本地预设"
                  value={index}
                  onChange={(e) => {
                    const i = +e.target.value
                    choose(i)
                    address(saved[i].base)
                    if (!old) set(saved[i].options)
                    secret('')
                    show('')
                  }}
                >
                  {saved.map((p, i) => (
                    <option key={p.name} value={i}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const list = saved.filter((_, i) => i !== index)
                    localStorage.setItem(PROFILES, JSON.stringify(list))
                    setSaved(list)
                    choose(0)
                    show('已删除预设。')
                  }}
                >
                  删除
                </button>
              </div>
            )}
            <label>
              服务地址
              <input
                type="url"
                required
                autoComplete="off"
                value={base}
                onChange={(e) => {
                  address(e.target.value)
                  secret('')
                  show('')
                }}
              />
            </label>
            <label>
              API Key
              <input
                type="password"
                autoComplete="off"
                placeholder="仅本机服务可留空"
                value={key}
                onChange={(e) => {
                  secret(e.target.value)
                  show('')
                }}
              />
            </label>
            <fieldset disabled={!!old}>
              <label>
                模型 ID
                <input
                  required
                  value={o.model}
                  placeholder="填写服务商的模型 ID"
                  onChange={(e) => change({ model: e.target.value })}
                />
              </label>
              <div className="pairFields">
                <label>
                  评测协议
                  <select
                    value={o.protocol}
                    onChange={(e) => change({ protocol: e.target.value as Options['protocol'] })}
                  >
                    <option value="strict">Strict</option>
                    <option value="checkpoint">Checkpoint</option>
                  </select>
                </label>
                <label>
                  思考档位
                  <input
                    list="efforts"
                    value={o.effort}
                    placeholder="服务商默认"
                    onChange={(e) => change({ effort: e.target.value })}
                  />
                </label>
                <datalist id="efforts">
                  {['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </datalist>
              </div>
              <label>
                测试范围
                <select value={scope} onChange={(e) => select(e.target.value)}>
                  {ids && <option value="selection">当前选择 · {ids.length} 题</option>}
                  {b.suites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} · {s.ids.length} 题
                    </option>
                  ))}
                </select>
              </label>
              <div className="pairFields">
                {numberField('每题限时（秒）', 'timeout', 1, 3600)}
                {numberField('并发数', 'concurrency', 1, 16)}
              </div>
              <details>
                <summary>高级设置与费用</summary>
                <label>
                  实验名称
                  <input
                    maxLength={60}
                    placeholder="留空自动命名"
                    value={name}
                    onChange={(e) => title(e.target.value)}
                  />
                </label>
                <label>
                  思考模式 · 部分网关支持
                  <select
                    value={o.thinking}
                    onChange={(e) => change({ thinking: e.target.value as Options['thinking'] })}
                  >
                    <option value="default">不发送 thinking 参数</option>
                    <option value="enabled">开启</option>
                    <option value="disabled">关闭</option>
                  </select>
                </label>
                <div className="pairFields">
                  {numberField('每分钟请求数 · 0 不限', 'rpm', 0, 6000)}
                  {numberField('网络重试次数', 'retries', 0, 5)}
                </div>
                <div className="pairFields">
                  {numberField('温度', 'temperature', 0, 2, true)}
                  {numberField('输出上限 · 0 默认', 'maxTokens', 0, 1000000)}
                </div>
                <label>
                  输出上限字段
                  <select
                    value={o.tokenField}
                    onChange={(e) => change({ tokenField: e.target.value as Options['tokenField'] })}
                  >
                    <option>max_completion_tokens</option>
                    <option>max_tokens</option>
                  </select>
                </label>
                <div className="pairFields">
                  {numberField('每百万输入 $', 'inputPrice', 0, 100000, true)}
                  {numberField('每百万输出 $', 'outputPrice', 0, 100000, true)}
                </div>
                <div className="actions">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={o.stream}
                      onChange={(e) => change({ stream: e.target.checked })}
                    />
                    流式输出
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      disabled={!o.stream}
                      checked={o.streamUsage}
                      onChange={(e) => change({ streamUsage: e.target.checked })}
                    />
                    请求用量
                  </label>
                </div>
              </details>
            </fieldset>
            <div className="actions">
              {!old && (
                <button type="button" onClick={saveProfile}>
                  <Save />
                  保存预设
                </button>
              )}
              <button type="button" onClick={probe}>
                {testing ? '检测中…' : '检测连接'}
              </button>
            </div>
            <small>检测会实际请求 1–2 次，可能产生费用。</small>
            {message && (
              <p role="status">
                <Check />
                {message}
              </p>
            )}
            <div className="summarybox">
              {old
                ? '续跑保留已完成答卷。中断题可能重复计费，检查点中断时间计入时限。'
                : o.protocol === 'checkpoint'
                  ? '每题最多 8 次查时或暂存，所有轮次共用时限。'
                  : '每题独立单轮作答，不提供工具。'}
              <div className="row">
                <b>{count} 道题</b>本轮上限{' '}
                {(count - (old?.predictions.length ?? 0)) *
                  (o.protocol === 'checkpoint' ? 9 : 1) *
                  (o.retries + 1)}{' '}
                次请求
              </div>
            </div>
            {error && <p role="alert">{error}</p>}
            <button type="submit" className="primary full">
              <Play />
              {old ? '继续运行' : '开始测试'}
            </button>
          </fieldset>
        </form>
      )}
    </Dialog>
  )
}
