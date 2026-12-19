import { Clock3, Coins, MessagesSquare, ReceiptText } from 'lucide-react'
import { fmt, type ExternalRun, type Run } from '../lib/data'
import { POKER_COUNT } from '../../../packages/engine/poker.ts'
import type { RecordedUsage } from '../../../packages/cli/run'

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
const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 8,
})

export function WorkMetrics({ run }: { run: ExternalRun }) {
  const u = run.usage
  const turns = run.execution?.turns
  return (
    <div className="workMetrics">
      {u?.elapsed_seconds != null && (
        <span>
          <Clock3 />
          {duration(u.elapsed_seconds)}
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

export function UsageRows(props: { run: Run } | { creator: RecordedUsage }) {
  const run = 'run' in props ? props.run : undefined
  const external =
    'creator' in props ? props.creator : run?.protocol === 'external' ? run.usage : undefined
  const u = external ?? run?.usage
  if (!u) return null
  const cached = external?.cached_input_tokens
  const input = cached != null && u.input_tokens != null ? cached + u.input_tokens : undefined
  const task =
    'creator' in props ? '制图' : run?.protocol === 'external' && run.switchrun ? '解题' : ''
  const showBreakdown = run?.protocol === 'external' || !run?.usage?.unmetered_requests
  return (
    <>
      {u.elapsed_seconds != null && (
        <Field
          label={(task || '总') + '耗时'}
          value={
            task && u.elapsed_seconds >= 60
              ? duration(u.elapsed_seconds) + '（' + fmt(u.elapsed_seconds) + ' 秒）'
              : duration(u.elapsed_seconds)
          }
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
      {task && input != null && cached != null && (
        <>
          <Field label="总输入 Token（含缓存）" value={input} />
          {input > 0 && (
            <Field
              label="缓存命中率"
              value={((100 * cached) / input).toFixed('creator' in props ? 2 : 1) + '%'}
            />
          )}
        </>
      )}
      {showBreakdown && (
        <Field
          label={external?.reasoning_tokens == null ? '输出 Token' : '输出 Token（含推理）'}
          value={u.output_tokens}
        />
      )}
      <Field label="其中推理 Token" value={external?.reasoning_tokens} />
      {'creator' in props && u.input_tokens != null && u.output_tokens != null && (
        <Field label="非缓存合计" value={u.input_tokens + u.output_tokens} />
      )}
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
