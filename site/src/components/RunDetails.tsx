import { Clock3, Coins, MessagesSquare, ReceiptText } from 'lucide-react'
import { fmt, type ExternalRun, type Run } from '../lib/data'
import { POKER_COUNT } from '../../../packages/engine/poker.ts'

function duration(seconds: number) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = +(seconds % 60).toFixed(3)
  return [
    hours && hours + ' 小时',
    minutes && minutes + ' 分',
    (rest || seconds === 0) && rest + ' 秒',
  ]
    .filter(Boolean)
    .join(' ')
}

export function elapsedDuration(run: Run) {
  const external = run.protocol === 'external' ? run.usage : undefined
  const seconds = external?.model_seconds ?? run.usage?.elapsed_seconds
  if (seconds == null) return '—'
  return duration(run.protocol === 'external' && run.switchrun ? Math.round(seconds) : seconds)
}

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 8,
})

export function WorkMetrics({ run }: { run: ExternalRun }) {
  const u = run.usage
  const turns = run.execution?.turns
  const seconds = u?.model_seconds ?? u?.elapsed_seconds
  return (
    <div className="workMetrics">
      {seconds != null && (
        <span>
          <Clock3 />
          {u?.model_seconds != null ? '模型 ' + duration(u.model_seconds) : elapsedDuration(run)}
        </span>
      )}
      {u?.total_tokens != null && (
        <span>
          <Coins />
          {fmt(u.total_tokens)} Token{u.cached_input_tokens != null && '（含缓存）'}
        </span>
      )}
      {u?.cost_usd != null && (
        <span>
          <ReceiptText />
          {dollars.format(u.cost_usd)}
        </span>
      )}
      {turns != null && (
        <span>
          <MessagesSquare />
          {fmt(turns)} 轮
        </span>
      )}
    </div>
  )
}

function Field({ label, value }: { label: string; value?: string | number | null }) {
  if (value == null) return null
  return (
    <>
      <dt>{label}</dt>
      <dd>{typeof value === 'number' ? fmt(value) : value}</dd>
    </>
  )
}

export function UsageRows({ run }: { run: Run }) {
  const external = run.protocol === 'external' ? run.usage : undefined
  const u = run.usage
  if (!u) return null
  const cached = external?.cached_input_tokens
  const showBreakdown = run.protocol === 'external' || !run.usage?.unmetered_requests
  return (
    <>
      {external?.model_seconds != null && (
        <Field label="模型调用耗时" value={duration(external.model_seconds)} />
      )}
      {u.elapsed_seconds != null && (
        <Field
          label="总耗时"
          value={duration(
            run.protocol === 'external' && run.switchrun
              ? Math.round(u.elapsed_seconds)
              : u.elapsed_seconds,
          )}
        />
      )}
      {external?.first_pass_seconds != null && (
        <>
          <Field label="首次通关耗时" value={duration(external.first_pass_seconds)} />
          {external.elapsed_seconds != null && (
            <Field
              label="首次通关后用时"
              value={duration(external.elapsed_seconds - external.first_pass_seconds)}
            />
          )}
        </>
      )}
      <Field label="模型调用次数" value={external?.model_calls} />
      <Field label="工具调用次数" value={external?.tool_calls} />
      {showBreakdown && (
        <Field label={cached == null ? '输入 Token' : '未命中输入 Token'} value={u.input_tokens} />
      )}
      <Field label="缓存命中 Token" value={cached} />
      <Field label="缓存写入 Token" value={external?.cache_write_tokens} />
      {showBreakdown && (
        <Field
          label={external?.reasoning_tokens == null ? '输出 Token' : '输出 Token（含推理）'}
          value={u.output_tokens}
        />
      )}
      <Field label="其中推理 Token" value={external?.reasoning_tokens} />
      <Field
        label={!external ? '已计量 Token' : cached == null ? '总 Token' : '总 Token（含缓存）'}
        value={u.total_tokens}
      />
      <Field label="单次最大上下文" value={external?.max_context_tokens} />
      <Field label="单次最高输入" value={external?.max_input_tokens} />
      <Field label="单次最高输出" value={external?.max_output_tokens} />
      {u.cost_usd != null && (
        <Field label={external ? '费用' : '估计费用'} value={dollars.format(u.cost_usd)} />
      )}
    </>
  )
}

export function WorkDetails({ run, title = run.name }: { run: ExternalRun; title?: string }) {
  return (
    <div className="runDetails">
      <h3>{title}</h3>
      <dl>
        <Field label="运行日期" value={run.date} />
        <Field label="运行工具" value={run.tool} />
        <Field label="思考档位" value={run.effort} />
        {run.judge && (
          <Field
            label="评审裁判"
            value={
              run.judge.model +
              (run.judge.blind ? '（盲评）' : '') +
              (run.judge.date ? ' · ' + run.judge.date : '')
            }
          />
        )}
        <Field label="交互轮数" value={run.execution?.turns} />
        <Field label="人工干预次数" value={run.execution?.human_interventions} />
        {run.poker && run.usage?.development_games != null && (
          <Field
            label="开发局数"
            value={fmt(run.usage.development_games) + ' / ' + fmt(POKER_COUNT) + ' 局'}
          />
        )}
        <UsageRows run={run} />
      </dl>
      {run.usage?.note && <p>{run.usage.note}</p>}
    </div>
  )
}
