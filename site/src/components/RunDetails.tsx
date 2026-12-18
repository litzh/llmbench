import { Clock3, Coins, MessagesSquare, ReceiptText } from 'lucide-react'
import { fmt, type ExternalRun, type Run } from '../lib/data'
import { POKER_COUNT } from '../../../packages/engine/poker.ts'

function duration(seconds: number) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = +(seconds % 60).toFixed(3)
  return [hours && hours + ' 小时', minutes && minutes + ' 分', (rest || seconds === 0) && rest + ' 秒']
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

export function UsageRows({ run }: { run: Run }) {
  const u = run.usage
  const cached = run.protocol === 'external' ? run.usage?.cached_input_tokens : undefined
  if (!u) return null
  const showBreakdown = run.protocol === 'external' || !run.usage?.unmetered_requests
  return (
    <>
      {u.elapsed_seconds != null && <Field label="总耗时" value={duration(u.elapsed_seconds)} />}
      {showBreakdown && (
        <Field label={cached == null ? '输入 Token' : '未命中输入 Token'} value={u.input_tokens} />
      )}
      <Field label="缓存命中 Token" value={cached} />
      {showBreakdown && <Field label="输出 Token" value={u.output_tokens} />}
      <Field
        label={
          run.protocol !== 'external' ? '已计量 Token' : cached == null ? '总 Token' : '总 Token（含缓存）'
        }
        value={u.total_tokens}
      />
      {u.cost_usd != null && (
        <Field label={run.protocol === 'external' ? '费用' : '估计费用'} value={dollars.format(u.cost_usd)} />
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
