import {
  buildHarnessRequest,
  requestHarnessTurn,
  type HarnessTurn,
  type ToolDefinition,
} from '../../../../packages/engine/chat.ts'
import type { ApiProtocol, Options } from '../../../../packages/engine/types.ts'
import { defaults, type Profile, type connection } from '../../lib/connections'

const apiLabels: Record<ApiProtocol, string> = {
  'openai-chat': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  gemini: 'Google Gemini',
  anthropic: 'Anthropic Messages',
}

const apiExamples: Record<ApiProtocol, string> = {
  'openai-chat': 'https://api.openai.com/v1',
  'openai-responses': 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1',
}

export function connectionDraft(profile?: Profile) {
  const options = { ...defaults, ...profile?.options }
  if (options.api === 'openai-responses') options.thinking = 'default'
  return {
    profile: profile?.name ?? '',
    base: profile?.base ?? '',
    key: profile?.apiKey ?? '',
    options,
  }
}

// Probe the same wire protocol as a run without opening a session or sending a task.
export async function checkHarnessConnection(
  { url, key, options }: ReturnType<typeof connection>,
  withTools: boolean,
  signal: AbortSignal,
) {
  const tools: ToolDefinition[] = withTools
    ? [
        {
          name: 'harness_probe',
          description: '取得连接检测结果。',
          parameters: { type: 'object', properties: {}, additionalProperties: false },
        },
      ]
    : []
  const prompt = withTools ? '先调用一次 harness_probe，收到工具返回值后只回复 OK。' : '只回复 OK。'
  const history: HarnessTurn[] = []
  async function request(allowed: ToolDefinition[]) {
    const prepared = buildHarnessRequest(
      options,
      undefined,
      prompt,
      undefined,
      history,
      allowed,
      allowed.length > 0,
    )
    return requestHarnessTurn(
      url,
      key,
      prepared,
      allowed.map((t) => t.name),
      1,
      signal,
      { input: null, output: null },
      () => {},
    )
  }
  const initial = await request(tools)
  if (withTools) {
    if (initial.status === 'ok') return '连接成功，但模型没有调用工具，尚未验证工具往返。'
    if (initial.status !== 'tool_calls' || initial.calls.length !== 1)
      throw new Error('模型没有返回有效的工具调用。')
    const { raw, reasoning, content, calls } = initial
    history.push({ raw, reasoning, content, calls: [{ call: calls[0], result: { ok: true } }] })
  }
  const reply = withTools ? await request([]) : initial
  if (reply.status !== 'ok') throw new Error('接口未返回完整的文本答案。')
  return withTools ? '连接成功，工具往返正常。' : '连接成功，文本请求正常。'
}

type Draft = ReturnType<typeof connectionDraft>

export default function HarnessConnection({
  draft,
  savedProfiles,
  onChange,
  disabled,
}: {
  draft: Draft
  savedProfiles: Profile[]
  onChange: (value: Draft) => void
  disabled: boolean
}) {
  const { profile, base, key, options } = draft
  function changeOptions(patch: Partial<Options>) {
    onChange({ ...draft, options: { ...options, ...patch } })
  }

  return (
    <fieldset className="wh-connection" disabled={disabled}>
      <div className="wh-api-grid">
        <label>
          <span>复用本地预设</span>
          <select
            value={profile}
            onChange={(e) =>
              onChange(connectionDraft(savedProfiles.find((p) => p.name === e.target.value)))
            }
          >
            <option value="">手动填写连接…</option>
            {savedProfiles.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>接口协议</span>
          <select
            value={options.api}
            onChange={(e) =>
              changeOptions({ api: e.target.value as ApiProtocol, thinking: 'default' })
            }
          >
            {(Object.keys(apiLabels) as ApiProtocol[]).map((k) => (
              <option key={k} value={k}>
                {apiLabels[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>服务地址（Base URL）</span>
          <input
            type="url"
            placeholder={apiExamples[options.api]}
            value={base}
            onChange={(e) => onChange({ ...draft, profile: '', base: e.target.value, key: '' })}
          />
        </label>
        <label>
          <span>模型 ID</span>
          <input
            type="text"
            placeholder="填写模型 ID"
            value={options.model}
            onChange={(e) => changeOptions({ model: e.target.value })}
          />
        </label>
        <label>
          <span>API Key（修改地址后清空）</span>
          <input
            type="password"
            autoComplete="off"
            placeholder="本机回环地址可留空"
            value={key}
            onChange={(e) => onChange({ ...draft, profile: '', key: e.target.value })}
          />
        </label>
        <label>
          <span>思考档位（可选）</span>
          <input
            type="text"
            placeholder="如 high / medium / low"
            value={options.effort}
            onChange={(e) => changeOptions({ effort: e.target.value })}
          />
        </label>
      </div>
      <details className="wh-advanced">
        <summary>高级模型参数</summary>
        <div className="wh-api-grid">
          {options.api !== 'openai-responses' && (
            <label>
              <span>思考模式</span>
              <select
                value={options.thinking}
                onChange={(e) => changeOptions({ thinking: e.target.value as Options['thinking'] })}
              >
                <option value="default">默认</option>
                <option value="enabled">
                  {options.api === 'anthropic' ? '自适应开启' : '开启'}
                </option>
                <option value="disabled">关闭</option>
              </select>
            </label>
          )}
          <label>
            <span>温度</span>
            <input
              type="number"
              min={0}
              max={2}
              step="any"
              placeholder="默认"
              value={options.temperature ?? ''}
              onChange={(e) =>
                changeOptions({ temperature: e.target.value ? e.target.valueAsNumber : undefined })
              }
            />
          </label>
          <label>
            <span>输出上限（0 为默认）</span>
            <input
              type="number"
              min={0}
              max={1000000}
              value={Number.isNaN(options.maxTokens) ? '' : options.maxTokens}
              onChange={(e) => changeOptions({ maxTokens: e.target.valueAsNumber })}
            />
          </label>
          {options.api === 'openai-chat' && (
            <label>
              <span>输出上限字段</span>
              <select
                value={options.tokenField}
                onChange={(e) =>
                  changeOptions({ tokenField: e.target.value as Options['tokenField'] })
                }
              >
                <option>max_completion_tokens</option>
                <option>max_tokens</option>
              </select>
            </label>
          )}
          <label className="wh-check">
            <input
              type="checkbox"
              checked={options.stream}
              onChange={(e) => changeOptions({ stream: e.target.checked })}
            />
            流式输出
          </label>
          {options.api === 'openai-chat' && (
            <label className="wh-check">
              <input
                type="checkbox"
                disabled={!options.stream}
                checked={options.streamUsage}
                onChange={(e) => changeOptions({ streamUsage: e.target.checked })}
              />
              请求流式用量
            </label>
          )}
        </div>
      </details>
    </fieldset>
  )
}
