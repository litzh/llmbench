import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { parseRun } from '../packages/cli/run.ts'

const meta = { model: 'Full-Model-1.2', date: '2026-12-17' }

test('外部运行记录兼容空费用与缺省字段，保留显式零值', () => {
  const blank = parseRun({ ...meta, usage: parse('cost_usd: ') }, true)
  assert.equal(blank.usage?.cost_usd, undefined)
  assert.ok(!JSON.stringify(blank).includes('cost_usd'))
  assert.equal(parseRun(meta, true).usage, undefined)
  const free = parseRun(
    {
      ...meta,
      usage: { cost_usd: 0, elapsed_seconds: 2.25 },
      execution: { turns: 1, human_interventions: 0 },
    },
    true,
  )
  assert.equal(free.usage?.cost_usd, 0)
  assert.equal(free.execution?.human_interventions, 0)
  assert.equal(free.usage?.total_tokens, undefined)
})

test('缓存用量独立计数，校验完整的分项，保留仅提供的总量', () => {
  const usage = { input_tokens: 5, cached_input_tokens: 16, output_tokens: 4, total_tokens: 25 }
  assert.deepEqual(parseRun({ ...meta, usage }, true).usage, usage)
  assert.throws(() => parseRun({ ...meta, usage: { ...usage, total_tokens: 9 } }, true))
  assert.equal(parseRun({ ...meta, usage: { total_tokens: 25 } }, true).usage?.total_tokens, 25)
})

test('拒绝无效指标和额外字段，推理评测不接受手填用量', () => {
  for (const extra of [
    { usage: { elapsed_seconds: -1 } },
    { usage: { cost_usd: -0.1 } },
    { usage: { input_tokens: 1.2 } },
    { usage: { unknown: 1 } },
    { execution: { turns: '2' } },
    { execution: { human_interventions: -1 } },
  ])
    assert.throws(() => parseRun({ ...meta, ...extra }, true))
  assert.throws(() => parseRun({ ...meta, usage: { cost_usd: 1 } }, false))
  assert.throws(() => parseRun({ ...meta, execution: { turns: 2 } }, false))
})
