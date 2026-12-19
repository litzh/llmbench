import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { compilePrompts, parseRun, runId } from '../packages/cli/run.ts'
import { slug } from '../packages/engine/types.ts'

const meta = { model: 'Full-Model-1.2', date: '2026-12-17' }

test('首次通关耗时可留空，记录时不应超过最终提交耗时', () => {
  const record = (first_pass_seconds?: number) =>
    parseRun({ ...meta, usage: { first_pass_seconds, elapsed_seconds: 8.5 } }, true).usage
  assert.equal(record()?.first_pass_seconds, undefined)
  assert.equal(record(8.5)?.first_pass_seconds, 8.5)
  assert.throws(() => record(9), /首次通关/)
  assert.throws(() => record(-1))
})

test('实验 ID 保留版本号中的点，其他 ID 和目录边界仍受限制', () => {
  for (const id of ['kimi-k3.1-pro-high-kimi-code', 'deepseek-v4.1-flash-1214-high-dsh', 'run-1'])
    assert.equal(runId.parse(id), id)
  assert.equal(slug.safeParse('k3.1').success, false)
  for (const id of [
    '.',
    '..',
    '.hidden',
    'a.',
    'a..b',
    '../a',
    'a/b',
    'a\\b',
    'constructor',
    'x'.repeat(101),
  ])
    assert.equal(runId.safeParse(id).success, false, id)
})

test('按发送顺序编译附加提示词，保留行内和文件中的 Markdown 原文', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'llmbench-prompts-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = '## 验证\n\n- **重放**\n- 逆向装回\n'
  writeFileSync(join(dir, '验证.md'), file)
  const extra = parse(`additional_prompts:
  - 复核两环朝向。
  - title: 碰撞
    text: |-
      检查 **中间位置**。

          checkMove()
  - file: 验证.md
`)
  const run = parseRun({ ...meta, ...extra }, true)
  const prompts = compilePrompts(dir, run.additional_prompts!)
  assert.deepEqual(
    prompts.map((p) => p.title),
    [undefined, '碰撞', undefined],
  )
  assert.deepEqual(
    prompts.map((p) => p.text),
    ['复核两环朝向。', '检查 **中间位置**。\n\n    checkMove()', file],
  )
  assert.match(JSON.stringify(prompts[1].tree), /"tagName":"strong"/)
  assert.match(JSON.stringify(prompts[2].tree), /"tagName":"h2"/)
  assert.equal(run.execution, undefined)
  assert.equal(parseRun(meta, true).additional_prompts, undefined)
  assert.throws(() => parseRun({ ...meta, ...extra }, false), /外部作品/)
  writeFileSync(join(dir, '验证.md'), ' \n')
  assert.throws(() => compilePrompts(dir, run.additional_prompts!), /验证.md/)
  assert.throws(() => compilePrompts(dir, [{ file: 'missing.md' }]), /missing.md/)
})

test('拒绝空提示词、歧义配置和运行目录以外的文件', () => {
  for (const item of [
    '  ',
    { title: '缺少正文' },
    { text: 'a', file: 'b.md' },
    { file: '../prompt.md' },
    { file: 'sub\\prompt.md' },
    { file: '/tmp/prompt.md' },
    { file: 'https://example.org/prompt.md' },
    { file: 'artifact.html' },
  ]) {
    assert.throws(() => parseRun({ ...meta, additional_prompts: [item] }, true))
  }
})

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

test('开发局数允许缺省和零局，限制为开发额度内的整数', () => {
  const usage = (development_games: number) =>
    parseRun({ ...meta, usage: { development_games } }, true)
  for (const n of [0, 474, 1000]) assert.equal(usage(n).usage?.development_games, n)
  for (const n of [-1, 0.1, 1001]) assert.throws(() => usage(n))
  assert.equal(parseRun({ ...meta, usage: {} }, true).usage?.development_games, undefined)
})

test('缓存用量独立计数，校验完整的分项，保留仅提供的总量', () => {
  const usage = { input_tokens: 5, cached_input_tokens: 16, output_tokens: 4, total_tokens: 25 }
  assert.deepEqual(parseRun({ ...meta, usage }, true).usage, usage)
  assert.throws(() => parseRun({ ...meta, usage: { ...usage, total_tokens: 9 } }, true))
  assert.equal(parseRun({ ...meta, usage: { total_tokens: 25 } }, true).usage?.total_tokens, 25)
})

test('推理用量属于输出，保留零缓存写入与参考成绩的可见性', () => {
  const usage = {
    input_tokens: 218829,
    cached_input_tokens: 25779708,
    cache_write_tokens: 0,
    output_tokens: 78505,
    reasoning_tokens: 43149,
    total_tokens: 26077042,
  }
  const execution = { reference_frames_visible: true }
  const run = parseRun({ ...meta, execution, usage }, true)
  assert.deepEqual(run.usage, usage)
  assert.equal(run.execution?.reference_frames_visible, true)
  assert.throws(() => parseRun({ ...meta, usage: { ...usage, reasoning_tokens: 78506 } }, true))
  assert.throws(() => parseRun({ ...meta, usage: { ...usage, total_tokens: 26120191 } }, true))
})

test('拒绝无效指标和额外字段，推理评测不接受手填用量', () => {
  for (const extra of [
    { usage: { elapsed_seconds: -1 } },
    { usage: { model_calls: -1 } },
    { usage: { tool_calls: 1.5 } },
    { usage: { max_context_tokens: -1 } },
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
