import {
  harnessBudgetsSchema,
  harnessTiers,
  inferPreset,
  presetForTier,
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
  disabled,
  recommended,
}: {
  config: HarnessConfig
  onChange: (config: HarnessConfig) => void
  disabled: boolean
  recommended: HarnessTier
}) {
  const preset = inferPreset(config)
  const { capabilities, submission, context, limits } = config

  function applyPreset(tier: HarnessTier) {
    onChange({ ...presetForTier(tier), limits })
  }

  function toggle(key: Capability, value: boolean) {
    const next = { ...config, capabilities: { ...capabilities, [key]: value } }
    if (key === 'checkpoint' && !value) next.submission = { ...submission, recoverOnTimeout: false }
    if (key === 'status' && context.budgetFeedback !== 'automatic')
      next.context = { ...context, budgetFeedback: value ? 'onDemand' : 'hidden' }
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
    <section className="panel wh-card">
      <div className="wh-section-head">
        <h3>2. 辅助能力与单题预算</h3>
        <span className="wh-pill accent">当前配置：{preset === 'custom' ? '自定义' : preset}</span>
        <button type="button" disabled={disabled} onClick={() => applyPreset(recommended)}>
          应用推荐配置 {recommended}
        </button>
      </div>

      <div className="wh-tier-bar" role="group" aria-label="能力组合预设">
        {harnessTiers.map((t) => (
          <button
            key={t}
            type="button"
            disabled={disabled}
            aria-pressed={preset === t}
            className={'wh-tier-btn ' + (preset === t ? 'active' : '')}
            onClick={() => applyPreset(t)}
          >
            <b>{tierInfo[t].label}</b>
            <small>{tierInfo[t].short}</small>
          </button>
        ))}
      </div>
      <small className="wh-muted">
        切换场景保留当前配置。应用预设会更新辅助能力、交卷和预算反馈，保留已填额度。题目工具由题目阶段决定。
      </small>
      <div className="wh-cap-switches">
        {(Object.keys(capabilityLabels) as Capability[]).map((key) => (
          <label className="wh-cap-item" key={key}>
            <input
              type="checkbox"
              disabled={disabled}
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

      <div className="wh-budget-grid">
        <label>
          <span>交卷方式</span>
          <select
            disabled={disabled}
            value={submission.mode}
            onChange={(e) =>
              onChange({
                ...config,
                submission: { ...submission, mode: e.target.value as typeof submission.mode },
              })
            }
          >
            <option value="auto">自动（文本或 submit）</option>
            <option value="text">仅最终文本</option>
            <option value="tool">仅 submit 工具</option>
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

      <small className="wh-muted">上下文保留完整历史。同轮多次调用按模型给出的顺序执行。</small>
      <div className="wh-budget-grid">
        {limit('timeoutSeconds', '单题时限（秒）')}
        {limit('maxTurns', '最大轮次')}
        {limit('maxToolCallsPerTurn', '每轮最多调用数')}
        {limit('maxToolCalls', '工具总次数（交卷除外）')}
      </div>

      <details className="wh-advanced">
        <summary>资源上限与错误处理</summary>
        <div className="wh-budget-grid">
          {limit('maxConsecutiveErrors', '连续失败轮次')}
          {limit('maxToolOutputBytes', '工具返回（字节）')}
          {limit('memoryMaxKeys', '记忆键数')}
          {limit('memoryMaxBytes', '记忆容量（字节）')}
          {limit('sandboxMaxCalls', 'JS 调用次数')}
          {limit('sandboxTimeoutMs', '单次 JS 时限（毫秒）')}
          {limit('sandboxMemoryBytes', 'JS 内存（字节）')}
          {limit('sandboxMaxOutputBytes', 'JS 输出（字节）')}
          {limit('vfsMaxFiles', '工作区文件数')}
          {limit('vfsMaxBytes', '工作区容量（字节）')}
        </div>
      </details>
    </section>
  )
}
