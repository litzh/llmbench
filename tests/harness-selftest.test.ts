import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  builtinScenarios,
  createHarnessRun,
  getScenario,
  presetForTier,
  runHarnessCase,
  runHarnessScenario,
  type DemoScriptStep,
  type HarnessRunHost,
  type HarnessTask,
} from '../packages/engine/harness/index.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'
import { optionsSchema } from '../packages/engine/types.ts'

const host: HarnessRunHost = {
  options: optionsSchema.parse({ model: 'offline' }),
  mode: 'demo',
  sandbox: createNodeSandbox(),
  signal: new AbortController().signal,
  send: async () => assert.fail('自测不得调用模型'),
}

const [lock, vm, lab, ledger, gdp] = [
  'stateful-lock',
  'mini-vm',
  'science-lab',
  'vfs-bugfix',
  'gdp-brief',
].map((id) => getScenario(id)!.cases[0])
function editScript(
  task: HarnessTask,
  edit: (script: DemoScriptStep[]) => DemoScriptStep[],
): HarnessTask {
  return { ...task, demoScript: (caps, limit) => edit(task.demoScript!(caps, limit)) }
}
function call(name: string, args: Record<string, unknown> = {}) {
  return { name, arguments: args }
}
function step(...calls: NonNullable<DemoScriptStep['calls']>): DemoScriptStep {
  return { reasoning: '故障注入', calls }
}

describe('脚本自测与答案判分相互独立', () => {
  it('探测恰好耗尽工具配额时，使用自动发放的试卷，不重复领卷', async () => {
    for (const [task, name, count] of [
      [lock, 'act', 12],
      [lab, 'lab_run', 5],
    ] as const) {
      for (const tier of ['L0', 'L3'] as const) {
        const config = presetForTier(tier)
        config.limits.toolLimits = { [name]: count }
        const c = await runHarnessCase(task, config, host)
        assert.equal(c.grade?.score, 100)
        assert.equal(c.selfTest?.passed, true)
        assert.ok(!c.turns.flatMap((t) => t.toolCalls).some((call) => call.name === 'get_exam'))
      }
    }
  })
  it('每轮只许调用一次仍覆盖五个场景的关键检查', async () => {
    for (const scenario of builtinScenarios) {
      const config = presetForTier(scenario.recommendedTier)
      config.limits.maxToolCallsPerTurn = 1
      const c = await runHarnessCase(scenario.cases[0], config, host)
      assert.equal(c.grade?.score, 100, scenario.id)
      assert.equal(c.selfTest?.passed, true, scenario.id)
      assert.ok(c.selfTest.checks.some((check) => check.turn && check.name.length > 8))
      assert.ok(
        c.turns.every(
          (t) => t.toolCalls.length <= 1 && t.attempt.input === null && t.attempt.output === null,
        ),
      )
      if (scenario.id === 'mini-vm') {
        const runs = c.turns.flatMap((t) => t.toolCalls).filter((t) => t.name === 'vm_run')
        assert.equal(runs.length, 6)
        assert.deepEqual(
          runs.slice(0, 3).map((r) => r.output),
          runs.slice(3).map((r) => r.output),
        )
        assert.deepEqual(c.submission, {})
      }
    }
  })
  it('L0 根据实际探测结果预测，领卷后同批探索遭拒，即使答案正确也不计入通过数', async () => {
    const task = editScript(lock, (script) => {
      const exam = script.find((s) => s.calls?.[0]?.name === 'get_exam')!
      exam.calls!.push(call('act', { input: 'A' }))
      return script
    })
    const scenario = { ...getScenario('stateful-lock')!, cases: [task] }
    const run = await createHarnessRun({
      mode: 'demo',
      model: 'offline',
      api: 'openai-chat',
      config: presetForTier('L0'),
      scenario,
    })
    const done = await runHarnessScenario(run, scenario, host)
    const c = done.cases[0]
    const exam = c.turns.find((t) => t.toolCalls[0]?.name === 'get_exam')!
    assert.equal(exam.toolCalls[1].errorCode, 'not_available')
    assert.equal(c.grade?.score, 100)
    assert.equal(c.selfTest?.passed, false)
    assert.equal(done.passedCases, 0)
    assert.equal(c.facts.length, 0)
    assert.equal(c.answerSource, 'text')
  })
  it('篡改成功工具的中间结果仍被专门断言检出，隐藏复测独立通过', async () => {
    const task: HarnessTask = {
      ...vm,
      createSession(caps) {
        const session = vm.createSession(caps)
        const tool = session.tools!.find((t) => t.name === 'vm_run')!
        const execute = tool.execute
        tool.execute = async (args, ctx) => {
          const res = await execute(args, ctx)
          return { ...res, output: { ...(res.output as object), output: -1 } }
        }
        return session
      },
    }
    const c = await runHarnessCase(task, presetForTier('L0'), host)
    assert.equal(c.grade?.passed, true)
    assert.ok(c.turns.flatMap((t) => t.toolCalls).every((t) => t.ok))
    assert.equal(c.selfTest?.passed, false)
    assert.ok(c.selfTest.checks.some((a) => a.name === '文本程序 n=1' && !a.passed))
  })
  it('TaroVM 分别诊断源码文件丢失和超过 500 步', async () => {
    const task = editScript(vm, () => [
      step(
        call('fs_delete', { path: 'solution.taro' }),
        call('vm_run', { input: [5] }),
        call('vm_run', { input: [5], program: 'loop:\nPUSH 1\nJNZ loop' }),
      ),
    ])
    const c = await runHarnessCase(task, presetForTier('L4'), host)
    assert.match(c.turns[0].toolCalls[1].error!, /solution.taro/)
    assert.match(c.turns[0].toolCalls[2].error!, /超过 500 步/)
    assert.equal(c.selfTest?.passed, false)
  })
})

describe('科学实验的观测与试卷', () => {
  const measured = { temp: 24, catalyst: 2, ratio: 6 }
  it('题面不含目标，已实测的候选项被换掉，关闭实验后不再记录观测', async () => {
    const task = editScript(lab, () => [
      step(call('lab_run', measured), call('get_exam'), call('lab_run', measured)),
      { reasoning: '查看常驻试卷', answer: { predictions: [0, 0, 0] } },
    ])
    const config = presetForTier('L0')
    const session = task.createSession(config.capabilities)
    assert.doesNotMatch(JSON.stringify(session.input), /temp=24|"temp":24/)
    assert.equal(session.phase.material, undefined)
    const c = await runHarnessCase(task, config, host)
    const [, paper, late] = c.turns[0].toolCalls
    const { targets } = (paper.output as { result: { targets: unknown[] } }).result
    assert.equal(targets.length, 3)
    for (const target of targets) assert.notDeepEqual(target, measured)
    assert.equal(late.errorCode, 'not_available')
    assert.equal(c.turns[1].phase, 'predict')
    assert.ok(!c.turns[1].availableTools?.includes('lab_run'))
    assert.ok(c.turns[1].context?.paperId)
  })
  it('探索期间可反复运行分析脚本并继续实验，只有领卷后才关闭工具', async () => {
    const task = editScript(lab, () => [
      step(call('lab_run', measured), call('run_js', { code: 'throw new Error("failed")' })),
      step(
        call('lab_run', measured),
        call('run_js', { code: 'return FACTS.length' }),
        call('lab_run', measured),
      ),
      step(call('get_exam')),
    ])
    const c = await runHarnessCase(task, presetForTier('L3'), host)
    assert.equal(c.turns[0].phaseAfter, 'experiment')
    assert.equal(c.turns[1].phaseAfter, 'experiment')
    assert.ok(c.turns[1].toolCalls.every((c) => c.ok))
    assert.equal(c.turns[2].phaseAfter, 'predict')
    assert.equal(c.facts.length, 3)
  })
  it('额度耗尽或进入最后一轮时自动发卷', async () => {
    const task = editScript(lab, () => [
      step(call('lab_run', measured)),
      { reasoning: '按试卷格式回答', answer: { predictions: [0, 0, 0] } },
    ])
    for (const limit of [{ toolLimits: { lab_run: 1 } }, { maxTurns: 2 }]) {
      const config = presetForTier('L0')
      Object.assign(config.limits, limit)
      const c = await runHarnessCase(task, config, host)
      assert.equal(c.turns[1].phase, 'predict')
      assert.ok(c.turns[1].context?.paperId)
      assert.equal(c.answerSource, 'text')
    }
  })
  it('统一改变观测偏移量，脚本提交随之变化，独立判分仍然失败', async () => {
    const task: HarnessTask = {
      ...lab,
      createSession(caps) {
        const session = lab.createSession(caps)
        const tool = session.tools!.find((t) => t.name === 'lab_run')!
        const execute = tool.execute
        tool.execute = async (args, ctx) => {
          const res = await execute(args, ctx)
          const output = res.output as { yield: number }
          output.yield += 7
          res.factOutput = { yield: output.yield }
          return res
        }
        return session
      },
    }
    const c = await runHarnessCase(task, presetForTier('L3'), host)
    assert.deepEqual(c.submission, { predictions: [113, 103, 102] })
    assert.equal(c.selfTest?.passed, true)
    assert.equal(c.grade?.passed, false)
  })
})

describe('工作区、计算额度与可选交付', () => {
  it('插入失败脚本，记忆和源码同步回滚，修复仍可继续', async () => {
    const task = editScript(ledger, (script) => [
      step(
        call('run_js', {
          code: `memo.set('failed',true);fs.write('src/ledger.js','corrupted');throw new Error('rollback');`,
        }),
      ),
      ...script,
    ])
    const c = await runHarnessCase(task, presetForTier('L4'), host)
    assert.match(c.turns[0].toolCalls[0].error!, /rollback/)
    assert.ok(!Object.hasOwn(c.memory, 'failed'))
    assert.doesNotMatch(c.vfs['src/ledger.js'].content, /corrupted/)
    assert.equal(c.grade?.score, 100)
    assert.equal(c.selfTest?.passed, false)
  })
  it('同批第二次运行测试套件受题目工具与 JS 配额双重限制', async () => {
    const task = editScript(ledger, () => [step(call('run_suite'), call('run_suite'))])
    for (const limit of [{ toolLimits: { run_suite: 1 } }, { sandboxMaxCalls: 1 }]) {
      const config = presetForTier('L4')
      Object.assign(config.limits, limit)
      const c = await runHarnessCase(task, config, host)
      assert.equal(c.turns[0].toolCalls[0].ok, true)
      assert.equal(c.turns[0].toolCalls[1].errorCode, 'not_available')
      assert.equal(c.usage.jsCalls, 1)
      assert.equal(c.selfTest?.passed, false)
    }
  })
  it('同一核算规则适用于随题材料和只读文件，报告可选并单项检查', async () => {
    const noWorkspace = await runHarnessCase(gdp, presetForTier('L3'), host)
    const withWorkspace = await runHarnessCase(gdp, presetForTier('L4'), host)
    assert.deepEqual(withWorkspace.submission, noWorkspace.submission)
    assert.equal(noWorkspace.grade?.checks.length, 3)
    assert.equal(withWorkspace.grade?.checks.length, 4)
    const task = editScript(gdp, (steps) => [steps[0], steps[1], steps.at(-1)!])
    const absent = await runHarnessCase(task, presetForTier('L4'), host)
    assert.equal(absent.grade?.passed, true)
    assert.equal(absent.grade?.checks.length, 3)
    const bad = editScript(gdp, (steps) => [
      steps[0],
      steps[1],
      step(
        call('fs_write', {
          path: 'deliverables/report.md',
          content: '总净收入 9978.99 元。最高贡献渠道 direct。风险提示。',
        }),
      ),
      steps.at(-1)!,
    ])
    const mistaken = await runHarnessCase(bad, presetForTier('L4'), host)
    assert.deepEqual(
      mistaken.grade?.checks.map((c) => c.passed),
      [true, true, true, false],
    )
  })
})
