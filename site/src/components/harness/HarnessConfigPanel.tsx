import {
  harnessBudgetsSchema,
  harnessTiers,
  inferPreset,
  tierInfo,
  type Capability,
  type HarnessBudgets,
  type HarnessConfig,
  type HarnessScenario,
  type HarnessTier,
} from '../../../../packages/engine/harness/index.ts'

const capabilityLabels: Record<Capability, [string, string]> = {
  status: ['状态查询', '按需查询剩余时间和工具额度'],
  checkpoint: ['暂存答案', '保留候选答案，不提前判分'],
  memory: ['键值记忆', '按键读写本题的跨轮数据'],
  facts: ['事实账本', '查询题目工具产生的只读观测'],
  javascript: ['JavaScript 计算', '每次启动独立的 QuickJS 沙箱'],
  workspace: ['虚拟工作区', '读取素材，编辑本题的工作文件'],
  contextControl: ['主动管理上下文', '允许重置历史和写入摘要'],
}

export function activeCapabilities(config: HarnessConfig) {
  return (Object.keys(capabilityLabels) as Capability[])
    .filter((key) => config.capabilities[key])
    .map((key) => capabilityLabels[key][0])
}

export const historyLabels = {
  full: '完整历史',
  window: '最近 N 轮',
  budget: '按输入容量裁剪',
  stateless: '仅最近一次交互',
}

export function ScenarioRequirements({ scenario }: { scenario: HarnessScenario }) {
  return scenario.cases.map(({ requirements: req, title }, i) => {
    if (!req) return null
    const details = [
      req.description,
      req.tools?.length && '题目工具：' + req.tools.join('、'),
      req.capabilities?.length &&
        '必需能力：' + req.capabilities.map((k) => capabilityLabels[k][0]).join('、'),
      req.submission && (req.submission === 'text' ? '仅文本交卷' : '仅工具交卷'),
      req.minTurns && '至少 ' + req.minTurns + ' 轮',
    ].filter(Boolean)
    return details.length ? (
      <p key={i} className="wh-muted">
        {scenario.cases.length > 1 && <strong>{title} · </strong>}
        {details.join(' · ')}
      </p>
    ) : null
  })
}

type Feedback = HarnessConfig['context']['budgetFeedback']
type Limit = Exclude<keyof HarnessBudgets, 'toolLimits'>

export default function HarnessConfigPanel({
  config,
  onChange,
  onPreset,
  disabled,
  recommended,
  section = 'tools',
  free = false,
}: {
  config: HarnessConfig
  onChange: (config: HarnessConfig) => void
  onPreset: (tier: HarnessTier) => void
  disabled: boolean
  section?: 'tools' | 'context' | 'budget'
  free?: boolean
  recommended?: HarnessTier
}) {
  const preset = inferPreset(config)
  const { capabilities, submission, context, limits } = config

  function updateContext(patch: Partial<HarnessConfig['context']>) {
    onChange({ ...config, context: { ...context, ...patch } })
  }

  function toggle(key: Capability, value: boolean) {
    const next = { ...config, capabilities: { ...capabilities, [key]: value } }
    if (key === 'checkpoint' && !value) next.submission = { ...submission, recoverOnTimeout: false }
    if (key === 'status' && context.budgetFeedback !== 'automatic')
      next.context = { ...context, budgetFeedback: value ? 'onDemand' : 'hidden' }
    if (key === 'memory')
      next.context = { ...context, memoryInjection: value ? 'index' : 'manual', pinnedKeys: [] }
    onChange(next)
  }

  function setFeedback(budgetFeedback: Feedback) {
    onChange({
      ...config,
      context: { ...context, budgetFeedback },
      capabilities: {
        ...capabilities,
        status:
          budgetFeedback === 'automatic' ? capabilities.status : budgetFeedback === 'onDemand',
      },
    })
  }

  function limit(key: Limit, label: string) {
    const constraint = harnessBudgetsSchema.shape[key].unwrap()
    const min = constraint.minValue!
    const max = constraint.maxValue!
    const value = limits[key]
    const invalid = !Number.isInteger(value) || value < min || value > max
    return (
      <label>
        <span>{label}</span>
        <input
          type="number"
          disabled={disabled}
          min={min}
          max={max}
          aria-invalid={invalid}
          value={Number.isNaN(value) ? '' : value}
          onChange={(e) =>
            onChange({ ...config, limits: { ...limits, [key]: e.target.valueAsNumber } })
          }
        />
        {invalid && (
          <small>
            请输入 {min} 至 {max} 的整数
          </small>
        )}
      </label>
    )
  }

  return (
    <div className="wh-settings-config">
      {section === 'tools' && (
        <>
          <div className="wh-section-head">
            <h4>快捷预设</h4>
            <span className="wh-pill accent">
              当前配置：{preset === 'custom' ? '自定义' : preset}
            </span>
            {recommended && (
              <button type="button" disabled={disabled} onClick={() => onPreset(recommended)}>
                应用推荐配置 {recommended}
              </button>
            )}
          </div>

          <div className="wh-tier-bar" role="group" aria-label="能力组合预设">
            {harnessTiers.map((t) => (
              <button
                key={t}
                type="button"
                disabled={disabled}
                aria-pressed={preset === t}
                className={'wh-tier-btn ' + (preset === t ? 'active' : '')}
                onClick={() => onPreset(t)}
              >
                <b>{tierInfo[t].label}</b>
                <small>{tierInfo[t].short}</small>
              </button>
            ))}
          </div>
          <small className="wh-muted">
            快捷预设会更新辅助能力、交卷和上下文，保留已设置的预算。
          </small>
          <h4>辅助工具</h4>
          <div className="wh-cap-switches">
            {(Object.keys(capabilityLabels) as Capability[]).map((key) => (
              <label className="wh-cap-item" key={key}>
                <input
                  type="checkbox"
                  disabled={disabled || (free && (key === 'facts' || key === 'checkpoint'))}
                  checked={capabilities[key]}
                  onChange={(e) => toggle(key, e.target.checked)}
                />
                <span>
                  <b>{capabilityLabels[key][0]}</b>
                  <small>{capabilityLabels[key][1]}</small>
                </span>
              </label>
            ))}
          </div>

          {free ? (
            <p className="wh-settings-note">
              自由对话不使用交卷、暂存和事实账本。这些配置会保留，选择测试项目后生效。
            </p>
          ) : (
            <>
              <h4>交卷</h4>
              <div className="wh-budget-grid">
                <label>
                  <span>交卷方式</span>
                  <select
                    disabled={disabled}
                    value={submission.mode}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        submission: {
                          ...submission,
                          mode: e.target.value as typeof submission.mode,
                        },
                      })
                    }
                  >
                    <option value="auto">自动（文本或 submit）</option>
                    <option value="text">仅最终文本</option>
                    <option value="tool">仅 submit 工具</option>
                  </select>
                </label>
                <label className="wh-check">
                  <input
                    type="checkbox"
                    disabled={disabled || !capabilities.checkpoint}
                    checked={submission.recoverOnTimeout}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        submission: { ...submission, recoverOnTimeout: e.target.checked },
                      })
                    }
                  />
                  超时采用有效暂存答案
                </label>
              </div>
            </>
          )}
        </>
      )}
      {section === 'context' && (
        <>
          <div className="wh-budget-grid">
            <label>
              <span>历史策略</span>
              <select
                disabled={disabled}
                value={context.strategy}
                onChange={(e) => {
                  const strategy = e.target.value as typeof context.strategy
                  updateContext({
                    strategy,
                    keepLastTurns: strategy === 'window' ? context.keepLastTurns : 4,
                    maxInputBytes:
                      strategy === 'budget' && !context.maxInputBytes
                        ? 131072
                        : context.maxInputBytes,
                  })
                }}
              >
                {Object.entries(historyLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {context.strategy === 'window' && (
              <label>
                <span>保留最近轮次</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  disabled={disabled}
                  value={Number.isNaN(context.keepLastTurns) ? '' : context.keepLastTurns}
                  onChange={(e) => updateContext({ keepLastTurns: e.target.valueAsNumber })}
                />
              </label>
            )}
            <label>
              <span>输入上限（字节）</span>
              <input
                type="number"
                min={context.strategy === 'budget' ? 1 : 0}
                max={16777216}
                disabled={disabled}
                value={Number.isNaN(context.maxInputBytes) ? '' : context.maxInputBytes}
                onChange={(e) => updateContext({ maxInputBytes: e.target.valueAsNumber })}
              />
            </label>
            <label>
              <span>记忆注入</span>
              <select
                disabled={disabled || !capabilities.memory}
                value={context.memoryInjection}
                onChange={(e) =>
                  updateContext({
                    memoryInjection: e.target.value as typeof context.memoryInjection,
                    pinnedKeys: [],
                  })
                }
              >
                <option value="manual">按需读取</option>
                <option value="index">仅键名和大小</option>
                <option value="pinned">指定键的值</option>
                <option value="full">全部内容</option>
              </select>
            </label>
            <label>
              <span>预算反馈</span>
              <select
                disabled={disabled}
                value={context.budgetFeedback}
                onChange={(e) => setFeedback(e.target.value as Feedback)}
              >
                <option value="automatic">每轮自动反馈</option>
                <option value="onDemand">仅按需查询</option>
                <option value="hidden">隐藏并关闭状态查询</option>
              </select>
            </label>
            {context.memoryInjection === 'pinned' && (
              <label>
                <span>固定记忆键（逗号分隔）</span>
                <input
                  type="text"
                  disabled={disabled}
                  placeholder="plan,stats"
                  value={context.pinnedKeys.join(',')}
                  onChange={(e) =>
                    updateContext({
                      pinnedKeys: e.target.value.split(/[,，]/).map((key) => key.trim()),
                    })
                  }
                />
              </label>
            )}
          </div>
          <small className="wh-muted">
            {context.strategy === 'budget'
              ? '按 UTF-8 字节从最早的完整轮次开始裁剪。必需内容超限时停止。'
              : '输入上限为 0 时不限。达到上限会停止，本地字节数不能代替模型的 Token 限制。'}
          </small>
          {!capabilities.memory && (
            <p className="wh-settings-note">在「工具能力」开启键值记忆后，可以选择注入方式。</p>
          )}
        </>
      )}
      {section === 'budget' && (
        <>
          <h4>{free ? '单次回复上限' : '单题上限'}</h4>
          <small className="wh-muted">同轮多次调用按给出的顺序执行。</small>
          <div className="wh-budget-grid">
            {limit('timeoutSeconds', free ? '回复时限（秒）' : '单题时限（秒）')}
            {limit('maxTurns', '最大轮次')}
            {limit('maxToolCallsPerTurn', '每轮最多调用数')}
            {limit('maxToolCalls', free ? '工具总次数' : '工具总次数（交卷除外）')}
          </div>

          <h4>资源上限与错误处理</h4>
          <div className="wh-budget-grid">
            {limit('maxConsecutiveErrors', '连续失败轮次')}
            {limit('maxToolOutputBytes', '工具返回（字节）')}
            {limit('maxTurnOutputBytes', '单轮工具返回（字节）')}
            {limit('maxSummaryBytes', '主动摘要（字节）')}
            {limit('memoryMaxKeys', '记忆键数')}
            {limit('memoryMaxBytes', '记忆容量（字节）')}
            {limit('sandboxMaxCalls', 'JS 调用次数')}
            {limit('sandboxTimeoutMs', '单次 JS 时限（毫秒）')}
            {limit('sandboxMemoryBytes', 'JS 内存（字节）')}
            {limit('sandboxMaxOutputBytes', 'JS 输出（字节）')}
            {limit('vfsMaxFiles', '工作区文件数')}
            {limit('vfsMaxBytes', '工作区容量（字节）')}
          </div>
        </>
      )}
    </div>
  )
}
