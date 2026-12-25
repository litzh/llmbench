import { useEffect, useState } from 'react'
import { Plus, Cable, Bot, Radio, ShieldCheck } from 'lucide-react'
import { optionsSchema, type Options } from '../../packages/engine/types'
import type { Provider, Model, ConnectionView } from '../../packages/engine/local/connections'
import type { Actions } from './MatrixPanel'

const addProvider = (): Provider => ({
  id: crypto.randomUUID(),
  name: '',
  api: 'openai-chat',
  base: '',
  credential: 'memory',
  timeout: 600,
  concurrency: 2,
  rpm: 0,
})
const addModel = (provider: string): Model => ({
  id: crypto.randomUUID(),
  name: '',
  provider,
  tools: true,
  images: true,
  options: { ...optionsSchema.parse({ model: 'new' }), model: '' },
})
const probes = {
  text: '文本',
  stream: '流式',
  tool: '工具调用',
  feedback: '工具回传',
  history: '多轮对话',
  image: '图片',
  thinking: '思考输出',
}

function ProviderForm({
  initial,
  view,
  onSave,
  onCancel,
}: {
  initial: Provider
  view: ConnectionView
  onSave: (p: Provider, key?: string) => void
  onCancel: () => void
}) {
  const [p, edit] = useState(initial)
  const [key, setKey] = useState('')
  const previous = view.providers.find((old) => old.id === p.id)
  const unchanged =
    previous &&
    previous.api === p.api &&
    previous.proxy === p.proxy &&
    previous.base === p.base &&
    previous.credential === p.credential
  return (
    <form
      className="mx-box"
      onSubmit={(e) => {
        e.preventDefault()
        onSave(p, key || undefined)
      }}
    >
      <h3>
        <Cable size={17} />
        {previous ? '编辑连接' : '新增连接'}
      </h3>
      <div className="mx-grid">
        <label>
          连接名称
          <input
            required
            value={p.name}
            onChange={(e) => edit({ ...p, name: e.target.value })}
            placeholder="本机推理服务"
          />
        </label>
        <label>
          协议
          <select
            value={p.api}
            onChange={(e) => {
              edit({ ...p, api: e.target.value as Provider['api'] })
              setKey('')
            }}
          >
            <option value="openai-chat">OpenAI Chat</option>
            <option value="openai-responses">OpenAI Responses</option>
            <option value="anthropic">Anthropic</option>
            <option value="gemini">Gemini</option>
          </select>
        </label>
        <label className="mx-full">
          服务地址
          <input
            type="url"
            required
            value={p.base}
            onChange={(e) => {
              edit({ ...p, base: e.target.value })
              setKey('')
            }}
            placeholder="http://localhost:11434/v1"
          />
        </label>
        <label>
          凭据来源
          <select
            value={p.credential}
            onChange={(e) => {
              edit({ ...p, credential: e.target.value as Provider['credential'], env: undefined })
              setKey('')
            }}
          >
            <option value="memory">临时密钥 · 仅服务进程内存</option>
            <option value="env">已授权的环境变量</option>
            <option value="none">无需密钥 · 仅限本机</option>
          </select>
        </label>
        {p.credential === 'memory' && (
          <label>
            API Key
            <input
              type="password"
              autoComplete="new-password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={
                unchanged && previous.ready ? '已设置，留空保留' : '重启服务后需要重新填写'
              }
            />
          </label>
        )}
        {p.credential === 'env' && (
          <label>
            授权变量
            <select
              required
              value={p.env ?? ''}
              onChange={(e) => edit({ ...p, env: e.target.value })}
            >
              <option value="">请选择</option>
              {view.allowed.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
        )}
        {p.credential === 'env' && (
          <p className="mx-full">
            启动时通过 LLMBENCH_KEY_ENV
            设置允许读取的变量名，多个以逗号隔开。密钥会发送到上述地址，请确认您信任该服务和代理。
          </p>
        )}
      </div>
      <div className="mx-grid">
        <label>
          连接并发
          <input
            type="number"
            required
            min={1}
            max={32}
            value={p.concurrency}
            onChange={(e) => edit({ ...p, concurrency: Number(e.target.value) })}
          />
        </label>
        <label>
          每分钟请求数 · 0 不限
          <input
            type="number"
            min={0}
            max={6000}
            value={p.rpm}
            onChange={(e) => edit({ ...p, rpm: Number(e.target.value) })}
          />
        </label>
        <label>
          请求超时（秒）
          <input
            type="number"
            required
            min={1}
            max={3600}
            value={p.timeout}
            onChange={(e) => edit({ ...p, timeout: Number(e.target.value) })}
          />
        </label>
        <label>
          HTTP 代理（可选）
          <input
            type="url"
            placeholder="http://127.0.0.1:7890"
            value={p.proxy ?? ''}
            onChange={(e) => {
              edit({ ...p, proxy: e.target.value || undefined })
              setKey('')
            }}
          />
        </label>
      </div>
      <p>保存连接不会发起探测。更改服务地址、协议或代理后需重新提供凭据。</p>
      <div className="mx-row">
        <button className="primary">{previous?.paused ? '保存并重新启用' : '保存连接'}</button>
        <button type="button" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  )
}

function ModelForm({
  initial,
  view,
  onSave,
  onCancel,
}: {
  initial: Model
  view: ConnectionView
  onSave: (m: Model) => void
  onCancel: () => void
}) {
  const [m, edit] = useState(initial)
  const opts = m.options
  const patch = (values: Partial<Options>) => edit({ ...m, options: { ...opts, ...values } })
  return (
    <form
      className="mx-box"
      onSubmit={(e) => {
        e.preventDefault()
        onSave({ ...m, name: m.name.trim() || opts.model })
      }}
    >
      <h3>
        <Bot size={17} />
        {view.models.some((old) => old.id === m.id) ? '编辑模型' : '新增模型'} ·{' '}
        {view.providers.find((p) => p.id === m.provider)?.name}
      </h3>
      <div className="mx-grid">
        <label>
          请求模型 ID
          <input
            required
            placeholder="模型服务的 model 字段"
            value={opts.model}
            onChange={(e) => patch({ model: e.target.value })}
          />
        </label>
        <label>
          显示名称
          <input
            placeholder="默认使用模型 ID"
            value={m.name}
            onChange={(e) => edit({ ...m, name: e.target.value })}
          />
        </label>
        <label>
          收录模型映射
          <select
            value={m.canonical ?? ''}
            onChange={(e) => edit({ ...m, canonical: e.target.value || undefined })}
          >
            <option value="">收录时再指定</option>
            {view.registry.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · {r.id}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mx-row">
        <label>
          <input
            type="checkbox"
            checked={m.images}
            onChange={(e) => edit({ ...m, images: e.target.checked })}
          />
          支持图片
        </label>
        <label>
          <input
            type="checkbox"
            checked={m.tools}
            onChange={(e) => edit({ ...m, tools: e.target.checked })}
          />
          支持工具
        </label>
        <label>
          <input
            type="checkbox"
            checked={opts.stream}
            onChange={(e) => patch({ stream: e.target.checked })}
          />
          流式输出
        </label>
        {opts.stream && (
          <label>
            <input
              type="checkbox"
              checked={opts.streamUsage}
              onChange={(e) => patch({ streamUsage: e.target.checked })}
            />
            流式用量
          </label>
        )}
      </div>
      <div className="mx-grid">
        <label>
          模型并发
          <input
            type="number"
            min={1}
            max={16}
            required
            value={opts.concurrency}
            onChange={(e) => patch({ concurrency: Number(e.target.value) })}
          />
        </label>
        <label>
          每分钟请求数 · 0 不限
          <input
            type="number"
            min={0}
            max={6000}
            value={opts.rpm}
            onChange={(e) => patch({ rpm: Number(e.target.value) })}
          />
        </label>
        <label>
          输入单价 / 百万 Token
          <input
            type="number"
            min={0}
            step="any"
            placeholder="未知"
            value={opts.inputPrice ?? ''}
            onChange={(e) =>
              patch({ inputPrice: e.target.value ? Number(e.target.value) : undefined })
            }
          />
        </label>
        <label>
          输出单价 / 百万 Token
          <input
            type="number"
            min={0}
            step="any"
            placeholder="未知"
            value={opts.outputPrice ?? ''}
            onChange={(e) =>
              patch({ outputPrice: e.target.value ? Number(e.target.value) : undefined })
            }
          />
        </label>
      </div>
      <details>
        <summary>模型参数</summary>
        <div className="mx-grid">
          <label>
            思考模式
            <select
              value={opts.thinking}
              onChange={(e) => patch({ thinking: e.target.value as Options['thinking'] })}
            >
              <option value="default">默认</option>
              <option value="enabled">开启</option>
              <option value="disabled">关闭</option>
            </select>
          </label>
          <label>
            思考强度
            <input
              value={opts.effort}
              placeholder="默认"
              onChange={(e) => patch({ effort: e.target.value })}
            />
          </label>
          <label>
            温度
            <input
              type="number"
              min={0}
              max={2}
              step="any"
              placeholder="默认"
              value={opts.temperature ?? ''}
              onChange={(e) =>
                patch({ temperature: e.target.value ? Number(e.target.value) : undefined })
              }
            />
          </label>
          <label>
            输出上限 · 0 默认
            <input
              type="number"
              min={0}
              max={1000000}
              value={opts.maxTokens}
              onChange={(e) => patch({ maxTokens: Number(e.target.value) })}
            />
          </label>
          <label>
            Chat 输出参数
            <select
              value={opts.tokenField}
              onChange={(e) => patch({ tokenField: e.target.value as Options['tokenField'] })}
            >
              <option>max_completion_tokens</option>
              <option>max_tokens</option>
            </select>
          </label>
        </div>
      </details>
      <div className="mx-row">
        <button className="primary">保存模型</button>
        <button type="button" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  )
}

export default function ConnectionPanel({ call, run }: Actions) {
  const [view, setView] = useState<ConnectionView>()
  const [provider, setProvider] = useState<Provider>()
  const [model, setModel] = useState<Model>()
  const [probeId, setProbeId] = useState('')
  const [status, setStatus] = useState('')
  const refresh = async () => setView(await call<ConnectionView>('connections'))
  useEffect(() => {
    run(refresh)
  }, [])
  if (!view) return null
  const remove = (kind: 'provider' | 'model', id: string) => {
    if (confirm('确认移除？历史作答会保留。'))
      run(async () => {
        await call('removeConnection', { kind, id })
        await refresh()
      })
  }
  const probe = (id: string, kind: string) =>
    run(async () => {
      setStatus('正在探测…')
      try {
        const r = await call<{ pass: boolean; ms: number; count: number; status: string }>(
          'probe',
          { id, kind },
        )
        setStatus(
          [
            probes[kind as keyof typeof probes],
            r.pass ? '通过' : '未通过',
            r.status,
            r.count + ' 次请求',
            r.ms + ' ms',
          ].join(' · '),
        )
      } catch (e) {
        setStatus('探测失败')
        throw e
      }
    })
  return (
    <>
      <div className="mx-between">
        <p>连接按服务地址共用凭据、并发和请求额度。每个模型可以单独设置能力和价格。</p>
        {!provider && !model && (
          <button className="primary" onClick={() => setProvider(addProvider())}>
            <Plus size={15} />
            新增连接
          </button>
        )}
      </div>
      {provider && (
        <ProviderForm
          initial={provider}
          view={view}
          onSave={(p, key) =>
            run(async () => {
              const id = await call<string>('provider', { provider: p, key })
              await refresh()
              setProvider(undefined)
              if (!view.providers.some((old) => old.id === id)) setModel(addModel(id))
            })
          }
          onCancel={() => setProvider(undefined)}
        />
      )}
      {model && (
        <ModelForm
          initial={model}
          view={view}
          onSave={(m) =>
            run(async () => {
              await call('model', m)
              await refresh()
              setModel(undefined)
            })
          }
          onCancel={() => setModel(undefined)}
        />
      )}
      {!model && !provider && view.providers.length === 0 && (
        <div className="mx-box">
          <h3>
            <ShieldCheck size={17} />
            先保存一个模型连接
          </h3>
          <p>只在点击探测或启动测试时向模型发送请求。本机服务支持 HTTP 和免密钥模式。</p>
        </div>
      )}
      {!provider &&
        !model &&
        view.providers.map((p) => {
          const { ready, paused, ...config } = p
          return (
            <div className="mx-box" key={p.id}>
              <div className="mx-between">
                <h3>
                  <Cable size={17} />
                  {p.name}
                  <small className={ready && !paused ? '' : 'mx-warn'}>
                    {paused ? '已暂停' : ready ? '凭据就绪' : '待补密钥'}
                  </small>
                </h3>
                <div className="mx-row">
                  <button onClick={() => setModel(addModel(p.id))}>新增模型</button>
                  <button onClick={() => setProvider(config)}>编辑连接</button>
                  <button onClick={() => remove('provider', p.id)}>移除</button>
                </div>
              </div>
              <p>
                {p.api} · {p.base} · 并发 {p.concurrency} · {p.rpm || '不限'} RPM
              </p>
              {paused && <p className="mx-warn">{paused}。核对后请编辑并重新保存连接。</p>}
              {view.models
                .filter((m) => m.provider === p.id)
                .map((m) => (
                  <div className="mx-item" key={m.id}>
                    <div className="mx-between">
                      <div>
                        <strong>{m.name}</strong>
                        <p>
                          {m.options.model} · {m.options.stream ? '流式' : '非流式'} ·{' '}
                          {m.images ? '支持图片' : '纯文本'} · {m.tools ? '支持工具' : '无工具'}
                        </p>
                      </div>
                      <div className="mx-row">
                        <button
                          disabled={!ready || !!paused}
                          onClick={() => {
                            setStatus('')
                            setProbeId(probeId === m.id ? '' : m.id)
                          }}
                        >
                          <Radio size={15} />
                          探测
                        </button>
                        <button onClick={() => setModel(m)}>编辑模型</button>
                        <button onClick={() => remove('model', m.id)}>移除</button>
                      </div>
                    </div>
                    {probeId === m.id && (
                      <div className="mx-box">
                        <p>
                          每项会发起 1 次可能收费的请求，工具回传最多 2
                          次。探测结果不会自动更改模型能力。
                        </p>
                        <div className="mx-row">
                          {Object.entries(probes).map(([kind, name]) => (
                            <button key={kind} onClick={() => probe(m.id, kind)}>
                              {name}
                            </button>
                          ))}
                        </div>
                        {status && <p role="status">{status}</p>}
                      </div>
                    )}
                  </div>
                ))}
            </div>
          )
        })}
    </>
  )
}
