import { useState } from 'react'
import { Play } from 'lucide-react'
import { endpoint, ensure, optionsSchema, type Options } from '../../../../packages/engine/types.ts'
import { puzzles } from './registry'
import type { Puzzle } from '../../../../packages/engine/blackbox/puzzles.ts'
import { profiles } from '../Live'
import { Dialog } from '../ui'

export interface SetupConfig {
  url: string
  key: string
  options: Options
  selection: Puzzle[]
}
export default function Setup({
  p,
  close,
  run,
}: {
  p: Puzzle
  close: () => void
  run: (c: SetupConfig) => void
}) {
  const [saved] = useState(profiles)
  const [base, setBase] = useState(saved[0]?.base ?? 'https://api.openai.com/v1')
  const [key, secret] = useState('')
  const [model, change] = useState(saved[0]?.options.model ?? '')
  const [effort, setEffort] = useState(saved[0]?.options.effort ?? '')
  const [stream, setStream] = useState(saved[0]?.options.stream ?? true)
  const [scope, select] = useState(p.id)
  const [error, fail] = useState('')
  const selection = puzzles.filter((t) => scope === 'all' || scope === t.id)
  return (
    <Dialog title="模型测试" close={close}>
      <form
        className="liveForm"
        onSubmit={(e) => {
          e.preventDefault()
          try {
            const url = endpoint(base)
            ensure(
              key || ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname),
              '请填写 API Key',
            )
            ensure(
              !key || (!/\s/.test(key) && ![base, model, effort].some((v) => v.includes(key))),
              '请检查密钥，密钥只可出现在 API Key 栏',
            )
            const parsed = optionsSchema.safeParse({
              model,
              effort,
              timeout: Number(new FormData(e.currentTarget).get('seconds')),
              stream,
            })
            ensure(parsed.success, '请检查模型 ID、思考档位和限时')
            run({ url, key, options: parsed.data, selection })
          } catch (e) {
            fail(e instanceof TypeError ? '请检查服务地址' : (e as Error).message)
          }
        }}
      >
        <label>
          测试范围
          <select value={scope} onChange={(e) => select(e.target.value)}>
            {puzzles.map((o) => (
              <option key={o.id} value={o.id}>
                {o.id} · {o.title}
              </option>
            ))}
            <option value="all">全部例题 · {puzzles.length} 题</option>
          </select>
        </label>
        {!!saved.length && (
          <label>
            沿用连接预设
            <select
              defaultValue="0"
              onChange={(e) => {
                const config = saved[Number(e.target.value)]
                setBase(config.base)
                secret('')
                change(config.options.model)
                setEffort(config.options.effort)
                setStream(config.options.stream)
              }}
            >
              {saved.map((s, i) => (
                <option key={i} value={i}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          服务地址
          <input
            type="url"
            autoComplete="off"
            required
            value={base}
            onChange={(e) => {
              setBase(e.target.value)
              secret('')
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
            onChange={(e) => secret(e.target.value)}
          />
        </label>
        <label>
          模型 ID
          <input
            autoComplete="off"
            required
            placeholder="填写支持工具调用的模型 ID"
            value={model}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        <div className="pairFields">
          <label>
            思考档位
            <input value={effort} placeholder="默认" onChange={(e) => setEffort(e.target.value)} />
          </label>
          <label>
            每题限时（秒）
            <input name="seconds" required type="number" min="1" max="3600" defaultValue="600" />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={stream} onChange={(e) => setStream(e.target.checked)} />
          流式响应
        </label>
        <small>
          浏览器直连 Chat Completions，最多 {selection.reduce((sum, t) => sum + t.limit + 1, 0)}{' '}
          次请求，可能产生费用。需要服务商允许跨域和多轮工具调用。密钥仅用于本次实验。
        </small>
        {error && <p role="alert">{error}</p>}
        <button className="primary">
          <Play />
          开始测试
        </button>
      </form>
    </Dialog>
  )
}
