import { z } from 'zod'
import { modelConfigSchema } from 'modelkit'
import {
  createAgentSession,
  exportBackupZip,
  parseBackupBytes,
  presetForTier,
  replayFiles,
  resolveContext,
  runHarnessCase,
  sendAgentMessage,
  type HarnessRunRecord,
  type HarnessTask,
  type JsSandboxExecutor,
} from 'web-harness'
import { builtinScenarios } from 'web-harness/testing'

function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

// Only the provider is simulated. Return the real tool result to the conversation.
function requestTool(name: string, args: object): typeof fetch {
  return async (_, init) => {
    const last = JSON.parse(String(init?.body)).messages.at(-1)
    if (last.role === 'tool') {
      const { result, error } = JSON.parse(last.content)
      ensure(result, error ?? '工具执行失败')
      const content = String(result.value ?? result.content)
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })
    }
    const tool = { id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } }
    return Response.json({
      choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [tool] } }],
    })
  }
}

export async function exercise(sandbox: JsSandboxExecutor) {
  const options = modelConfigSchema.parse({ model: 'offline', stream: false })
  const host = { options, sandbox, signal: new AbortController().signal }
  const config = presetForTier('L4')
  config.limits.sandboxTimeoutMs = 5000
  const session = await createAgentSession({
    config,
    initialFiles: { input: { content: '21', readonly: true } },
  })
  const agent = { ...host, baseUrl: 'https://example.invalid/v1' }
  const first = await sendAgentMessage(
    session,
    { content: [{ type: 'text', text: '将 input 的两倍写入 output' }] },
    {
      ...agent,
      send: requestTool('run_js', {
        code: 'const n = Number(fs.read("input")) * 2; fs.write("output", String(n)); return n',
      }),
    },
  )
  ensure(first.cases[0].finalText === '42', first.cases[0].error ?? 'QuickJS 计算结果错误')
  const { bytes } = await exportBackupZip({ harnessRuns: [first] })
  const [backup] = await parseBackupBytes(bytes)
  const restored = backup.payload as unknown as HarnessRunRecord
  const trace = restored.cases[0]
  ensure(!replayFiles(trace, 0).output, '回放初始状态包含后续写入')
  const output = replayFiles(trace, 1).output.content
  ensure(output === '42', '回放未还原写入')
  const second = await sendAgentMessage(
    restored,
    { content: [{ type: 'text', text: '读取上次的 output' }] },
    { ...agent, send: requestTool('fs_read', { path: 'output' }) },
  )
  const followUp = second.cases[1]
  ensure(followUp.finalText === output, followUp.error ?? '文件未保留')
  const history = resolveContext(followUp, followUp.turns[0].context!).chat
  ensure(history?.[0]?.response === '42', '对话历史未恢复')

  const task: HarnessTask = {
    id: 'double',
    title: '自定义任务',
    createSession: () => ({
      input: { content: [{ type: 'text', text: '21 × 2 = ?' }] },
      phase: { id: 'answer' },
      answerSchema: z.int(),
      grade({ submission }) {
        const passed = submission === 42
        return { passed, score: Number(passed), maxScore: 1, summary: 'double', checks: [] }
      },
    }),
    demoScript: () => [{ reasoning: '使用已核对的结果', answer: Number(output) }],
  }
  const demo = { ...host, mode: 'demo' as const }
  const custom = await runHarnessCase(task, presetForTier('L0'), demo)
  ensure(custom.grade?.passed, custom.error ?? '自定义任务评分失败')

  const scenarios = []
  for (const scenario of builtinScenarios) {
    const preset = presetForTier(scenario.recommendedTier)
    preset.limits.sandboxTimeoutMs = 5000
    for (const item of scenario.cases) {
      const run = await runHarnessCase(item, preset, demo)
      ensure(run.selfTest?.passed && run.grade?.passed, run.error ?? item.id + ' 自测失败')
      scenarios.push({ id: item.id, score: run.grade.score, submission: run.submission })
    }
  }
  return {
    answers: second.cases.map((c) => c.finalText),
    output,
    score: custom.grade.score,
    scenarios,
  }
}
