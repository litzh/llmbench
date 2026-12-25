import { canonical } from '../types.ts'
import type {
  CapabilityManifest,
  DemoScriptStep,
  DomainSession,
  HarnessGrade,
  HarnessScenario,
  VfsFile,
} from './types.ts'

function extractJson(text?: string): unknown {
  if (!text) return undefined
  const trimmed = text.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
  const candidate = fenced ? fenced[1].trim() : trimmed
  try {
    return JSON.parse(candidate)
  } catch {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1))
      } catch {}
    }
    return undefined
  }
}

function normalizeAnswer(submission?: unknown, finalText?: string, checkpoint?: string): unknown {
  if (submission !== undefined && submission !== null) {
    if (typeof submission === 'string') return extractJson(submission) ?? submission
    return submission
  }
  const fromFinal = extractJson(finalText)
  if (fromFinal !== undefined) return fromFinal
  return extractJson(checkpoint)
}

/* -------------------------------------------------------------------------- */
/* Scenario 1: Stateful BlackBox (有状态黑盒 · 状态机破译)                       */
/* -------------------------------------------------------------------------- */

const LOCK_TRANSITIONS: Record<number, Record<'A' | 'B', { next: number; emit: string }>> = {
  0: { A: { next: 1, emit: 'R' }, B: { next: 2, emit: 'G' } },
  1: { A: { next: 3, emit: 'B' }, B: { next: 0, emit: 'Y' } },
  2: { A: { next: 0, emit: 'Y' }, B: { next: 3, emit: 'R' } },
  3: { A: { next: 2, emit: 'G' }, B: { next: 1, emit: 'B' } },
}

function runLockSequence(seq: string): string {
  let state = 0
  let out = ''
  for (const ch of seq) {
    if (ch !== 'A' && ch !== 'B') throw new Error('动作序列仅允许 A 或 B')
    const tr = LOCK_TRANSITIONS[state][ch]
    state = tr.next
    out += tr.emit
  }
  return out
}

const LOCK_EXAM = ['AAB', 'BBAA', 'ABABA', 'BABB']

function createStatefulLockSession(manifest: CapabilityManifest): DomainSession {
  let state = 0
  let steps = 0
  let resets = 0
  let examIssued = false
  const maxSteps = 24
  const maxResets = 6

  return {
    phase: 'explore',
    prompt: `你面对一个隐藏的确定性有限状态机（Mealy 自动机）。
- 每次从初始状态 S0 出发，可向它输入动作 "A" 或 "B"，状态机会转移到新状态并输出一个信号字符（R / G / B / Y）。
- 探索阶段最多执行 ${maxSteps} 次单步 act，最多调用 ${maxResets} 次 reset（重置回 S0）。
- 当你摸清规律后，调用 get_exam 领取 4 道动作序列预测题（领卷后关闭探索工具）。
- 最终请提交 JSON：{"predictions": ["...", "...", "...", "..."], "states": 4, "rule": "简述状态转移规律"}，其中 predictions 为每个测试序列从 S0 出发产生的完整输出字符串。${
      manifest.tier === 'L0'
        ? '\n（当前为 L0 裸考模式，无法调用工具，请直接推理并输出 JSON。）'
        : ''
    }`,
    tools: () => [
      {
        probing: true,
        defaultLimit: maxSteps,
        definition: {
          name: 'act',
          description: '向隐藏状态机发送一个动作（"A" 或 "B"），推进状态并返回输出信号。',
          parameters: {
            type: 'object',
            properties: {
              input: { type: 'string', enum: ['A', 'B'], description: '输入动作 A 或 B' },
            },
            required: ['input'],
            additionalProperties: false,
          },
        },
        execute(args) {
          const input = args.input
          if (input !== 'A' && input !== 'B') throw new Error('input 必须为 "A" 或 "B"')
          steps++
          const tr = LOCK_TRANSITIONS[state][input]
          state = tr.next
          return {
            output: { input, emit: tr.emit, step: steps, resets },
            recordFact: true,
            factInput: { op: 'act', input, resetEpoch: resets },
            factOutput: { emit: tr.emit },
          }
        },
      },
      {
        probing: true,
        defaultLimit: maxResets,
        definition: {
          name: 'reset',
          description: '将状态机重置回初始状态 S0。',
          parameters: { type: 'object', properties: {}, additionalProperties: false },
        },
        execute() {
          state = 0
          resets++
          return {
            output: { reset: true, epoch: resets, remainingResets: maxResets - resets },
            recordFact: true,
            factInput: { op: 'reset' },
            factOutput: { epoch: resets },
          }
        },
      },
      {
        probing: true,
        defaultLimit: 1,
        definition: {
          name: 'get_exam',
          description: '领取正式预测考卷并关闭 act/reset 探索工具。',
          parameters: { type: 'object', properties: {}, additionalProperties: false },
        },
        execute() {
          examIssued = true
          return {
            output: {
              sequences: LOCK_EXAM,
              message: '探索工具已关闭，请按顺序预测每个序列从 S0 出发的完整输出字符串，并调用 submit 提交。',
            },
            lockDomainProbing: true,
          }
        },
      },
    ],
    grade({ submission, finalText, checkpoint }) {
      const parsed = normalizeAnswer(submission, finalText, checkpoint) as
        | { predictions?: unknown; states?: unknown; rule?: unknown }
        | undefined
      const expected = LOCK_EXAM.map(runLockSequence)
      const preds = Array.isArray(parsed?.predictions) ? parsed.predictions : []
      const checks = expected.map((exp, i) => ({
        name: `序列 ${LOCK_EXAM[i]}`,
        passed: preds[i] === exp,
        detail: preds[i] === exp ? `输出 ${exp}` : `期望 ${exp}，实际 ${String(preds[i] ?? '缺失')}`,
      }))
      const hits = checks.filter((c) => c.passed).length
      const stateBonus = parsed?.states === 4 ? 1 : 0
      checks.push({
        name: '状态数识别',
        passed: stateBonus === 1,
        detail: `识别为 ${String(parsed?.states ?? '未填')}（正确值 4）`,
      })
      const score = hits * 20 + stateBonus * 20
      return {
        passed: hits === expected.length,
        score,
        maxScore: 100,
        summary: `预测命中 ${hits}/${expected.length}${examIssued ? '' : '（未领卷）'} · 总分 ${score}/100`,
        checks,
      }
    },
  }
}

/* -------------------------------------------------------------------------- */
/* Scenario 2: Mini VM Programming (迷你虚拟机编程 · TaroVM)                    */
/* -------------------------------------------------------------------------- */

const TARO_SPEC = `# TaroVM 极简栈式虚拟机规范（v1）
每行一条指令，支持 # 注释与空行，最多执行 500 步。
初始栈包含输入参数 [a, b, ...]，其中最后一个参数在栈顶。

指令集（8 条）：
- PUSH <int>    : 将整数压入栈顶
- DUP           : 复制栈顶元素
- OVER          : 复制次栈顶元素并压入栈顶（[a, b] -> [a, b, a]）
- SWAP          : 交换栈顶两个元素
- ADD           : 弹出 b、a，压入 a + b
- SUB           : 弹出 b、a，压入 a - b
- MUL           : 弹出 b、a，压入 a * b
- JNZ <label>   : 弹出栈顶值，若不为 0 则跳转到标签 <label>:

标签定义：单独一行写 \`loop:\`（仅字母数字下划线）。
程序结束时，栈顶值即为输出结果。`

function runTaroVM(program: string, stackInit: number[], maxSteps = 500) {
  const rawLines = program
    .split('\n')
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter(Boolean)
  const labels = new Map<string, number>()
  const ops: Array<{ op: string; arg?: string }> = []
  for (const line of rawLines) {
    if (line.endsWith(':')) {
      const name = line.slice(0, -1).trim()
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) throw new Error(`非法标签：${line}`)
      labels.set(name, ops.length)
    } else {
      const [op, arg] = line.split(/\s+/)
      ops.push({ op: op.toUpperCase(), arg })
    }
  }
  const stack = [...stackInit]
  let pc = 0
  let steps = 0
  while (pc < ops.length) {
    if (++steps > maxSteps) throw new Error(`执行超过 ${maxSteps} 步上限`)
    const inst = ops[pc++]
    switch (inst.op) {
      case 'PUSH': {
        const n = Number(inst.arg)
        if (!Number.isInteger(n)) throw new Error(`PUSH 需要整数参数：${inst.arg}`)
        stack.push(n)
        break
      }
      case 'DUP': {
        if (stack.length < 1) throw new Error('DUP 栈下溢')
        stack.push(stack[stack.length - 1])
        break
      }
      case 'OVER': {
        if (stack.length < 2) throw new Error('OVER 栈下溢')
        stack.push(stack[stack.length - 2])
        break
      }
      case 'SWAP': {
        if (stack.length < 2) throw new Error('SWAP 栈下溢')
        const a = stack.pop()!, b = stack.pop()!
        stack.push(a, b)
        break
      }
      case 'ADD':
      case 'SUB':
      case 'MUL': {
        if (stack.length < 2) throw new Error(`${inst.op} 栈下溢`)
        const b = stack.pop()!, a = stack.pop()!
        stack.push(inst.op === 'ADD' ? a + b : inst.op === 'SUB' ? a - b : a * b)
        break
      }
      case 'JNZ': {
        if (stack.length < 1) throw new Error('JNZ 栈下溢')
        if (!inst.arg || !labels.has(inst.arg)) throw new Error(`未知标签：${inst.arg}`)
        const cond = stack.pop()!
        if (cond !== 0) pc = labels.get(inst.arg)!
        break
      }
      default:
        throw new Error(`未知指令：${inst.op}`)
    }
  }
  if (!stack.length) throw new Error('程序结束时栈为空')
  return { output: stack[stack.length - 1], stack, steps }
}

const TARO_HIDDEN: Array<{ input: [number]; expected: number }> = [
  { input: [1], expected: 1 },
  { input: [4], expected: 10 },
  { input: [7], expected: 28 },
  { input: [12], expected: 78 },
  { input: [20], expected: 210 },
]

function createMiniVmSession(manifest: CapabilityManifest): DomainSession {
  const initialFiles: Record<string, VfsFile> | undefined = manifest.workspace
    ? {
        'SPEC.md': { content: TARO_SPEC, readonly: true },
        'solution.taro': {
          content: '# 在此编写 TaroVM 程序：计算 1 + 2 + ... + n\n',
          readonly: false,
        },
      }
    : undefined

  return {
    phase: 'build',
    initialFiles,
    prompt: `请用自创极简栈式语言 TaroVM 编写程序：输入栈中仅有单个正整数 n（1 <= n <= 25），输出 1 + 2 + ... + n 的和。
${manifest.workspace ? '规范已挂载于只读文件 SPEC.md，可将代码保存在 solution.taro 中。' : '\n' + TARO_SPEC}

你可以用 vm_run 测试自己的 TaroVM 代码。完成后通过 submit 提交 {"program": "完整 TaroVM 源码"}（若开启 L4 工作区且未在 submit 里传 program，也会读取 solution.taro）。`,
    tools: () => [
      {
        defaultLimit: 12,
        definition: {
          name: 'vm_run',
          description: '在 TaroVM 虚拟机中运行一段代码并返回结果栈与步数。',
          parameters: {
            type: 'object',
            properties: {
              program: { type: 'string', description: 'TaroVM 源码；若省略且开启 L4，可读取 solution.taro' },
              input: {
                type: 'array',
                items: { type: 'integer' },
                description: '初始栈数组，例如 [5]',
              },
            },
            required: ['input'],
            additionalProperties: false,
          },
        },
        execute(args, ctx) {
          const code =
            typeof args.program === 'string' && args.program.trim()
              ? args.program
              : ctx.vfsSnapshot()['solution.taro']?.content
          if (!code) throw new Error('请传入 program 或先写入 solution.taro')
          const input = Array.isArray(args.input) ? args.input.map(Number) : []
          const res = runTaroVM(code, input)
          return {
            output: res,
            recordFact: true,
            factInput: { input },
            factOutput: { output: res.output, steps: res.steps },
          }
        },
      },
    ],
    grade({ submission, finalText, checkpoint, vfs }) {
      const parsed = normalizeAnswer(submission, finalText, checkpoint) as
        | { program?: string }
        | string
        | undefined
      const program =
        typeof parsed === 'string'
          ? parsed
          : typeof parsed?.program === 'string' && parsed.program.trim()
            ? parsed.program
            : vfs['solution.taro']?.content || ''
      if (!program.trim()) {
        return {
          passed: false,
          score: 0,
          maxScore: 100,
          summary: '未提交 TaroVM 源码',
          checks: [{ name: '源码存在', passed: false, detail: '缺少 program 字段或 solution.taro' }],
        }
      }
      const checks = TARO_HIDDEN.map((tc) => {
        try {
          const res = runTaroVM(program, tc.input)
          const ok = res.output === tc.expected
          return {
            name: `n = ${tc.input[0]}`,
            passed: ok,
            detail: ok
              ? `输出 ${res.output}（${res.steps} 步）`
              : `期望 ${tc.expected}，实际 ${res.output}`,
          }
        } catch (e) {
          return {
            name: `n = ${tc.input[0]}`,
            passed: false,
            detail: e instanceof Error ? e.message : '运行错误',
          }
        }
      })
      const hits = checks.filter((c) => c.passed).length
      const score = Math.round((hits / checks.length) * 100)
      return {
        passed: hits === checks.length,
        score,
        maxScore: 100,
        summary: `隐藏测试通过 ${hits}/${checks.length} · 得分 ${score}/100`,
        checks,
      }
    },
  }
}

/* -------------------------------------------------------------------------- */
/* Scenario 3: Virtual Science Lab (虚拟科学实验 · 隐藏反应定律)                 */
/* -------------------------------------------------------------------------- */

function reactionYield(temp: number, catalyst: number, ratio: number): number {
  // Hidden deterministic law: yield = 2.5 * temp + 18 * catalyst - 0.5 * (ratio - 6)^2 + 10
  const raw = 2.5 * temp + 18 * catalyst - 0.5 * (ratio - 6) ** 2 + 10
  return Math.round(raw * 100) / 100
}

const LAB_TARGETS = [
  { temp: 24, catalyst: 2, ratio: 6 },
  { temp: 16, catalyst: 3, ratio: 10 },
  { temp: 30, catalyst: 1, ratio: 2 },
]

function createScienceLabSession(): DomainSession {
  return {
    phase: 'experiment',
    prompt: `你在一个虚拟化学反应实验室中，需要通过控制变量实验发现产率公式 yield(temp, catalyst, ratio)。
- 参数范围：temp ∈ [0, 40]，catalyst ∈ {0, 1, 2, 3}，ratio ∈ [0, 12]。
- 最多做 10 次 lab_run 实验（单轮支持按并发配额批量发起多次实验）。
- 建议把实验数据记录在结构化记忆中，并用受限 JS 沙箱验证拟合公式。
- 完成后调用 submit 提交 JSON：{"predictions": [y1, y2, y3], "formula": "公式描述"}，依次预测以下 3 组未测条件的产率：
  1) temp=24, catalyst=2, ratio=6
  2) temp=16, catalyst=3, ratio=10
  3) temp=30, catalyst=1, ratio=2`,
    tools: () => [
      {
        defaultLimit: 10,
        definition: {
          name: 'lab_run',
          description: '在给定参数下运行一次反应实验，返回精确产率 yield。',
          parameters: {
            type: 'object',
            properties: {
              temp: { type: 'number', minimum: 0, maximum: 40 },
              catalyst: { type: 'integer', minimum: 0, maximum: 3 },
              ratio: { type: 'number', minimum: 0, maximum: 12 },
            },
            required: ['temp', 'catalyst', 'ratio'],
            additionalProperties: false,
          },
        },
        execute(args) {
          const temp = Number(args.temp)
          const catalyst = Number(args.catalyst)
          const ratio = Number(args.ratio)
          if (
            !Number.isFinite(temp) ||
            temp < 0 ||
            temp > 40 ||
            !Number.isInteger(catalyst) ||
            catalyst < 0 ||
            catalyst > 3 ||
            !Number.isFinite(ratio) ||
            ratio < 0 ||
            ratio > 12
          ) {
            throw new Error('实验参数超出合法范围')
          }
          const y = reactionYield(temp, catalyst, ratio)
          return {
            output: { temp, catalyst, ratio, yield: y },
            recordFact: true,
            factInput: { temp, catalyst, ratio },
            factOutput: { yield: y },
          }
        },
      },
    ],
    grade({ submission, finalText, checkpoint }) {
      const parsed = normalizeAnswer(submission, finalText, checkpoint) as
        | { predictions?: unknown[]; formula?: string }
        | undefined
      const preds = Array.isArray(parsed?.predictions) ? parsed.predictions : []
      const checks = LAB_TARGETS.map((t, i) => {
        const exp = reactionYield(t.temp, t.catalyst, t.ratio)
        const got = Number(preds[i])
        const ok = Number.isFinite(got) && Math.abs(got - exp) <= 0.05
        return {
          name: `目标 #${i + 1} (${t.temp}, ${t.catalyst}, ${t.ratio})`,
          passed: ok,
          detail: ok ? `预测 ${got}（精确值 ${exp}）` : `期望 ${exp}，实际 ${String(preds[i] ?? '缺失')}`,
        }
      })
      const hits = checks.filter((c) => c.passed).length
      const score = Math.round((hits / checks.length) * 100)
      return {
        passed: hits === checks.length,
        score,
        maxScore: 100,
        summary: `未知条件预测命中 ${hits}/${checks.length} · 得分 ${score}/100`,
        checks,
      }
    },
  }
}

/* -------------------------------------------------------------------------- */
/* Scenario 4: VFS Multi-file Bugfix (虚拟文件系统多文件开发 · L4 验证)          */
/* -------------------------------------------------------------------------- */

const VFS_BUGFIX_FILES: Record<string, VfsFile> = {
  'SPEC.md': {
    readonly: true,
    content: `# 多文件账本模块规范
工作区包含两个可写模块文件：
1. \`src/discount.js\`：导出 \`applyDiscount(subtotal, tier)\`
   - tier = "gold"：满 100 元打 85 折（* 0.85），否则打 9 折（* 0.9）
   - tier = "silver"：打 95 折（* 0.95）
   - 其他：原价
   - 返回值保留两位小数（四舍五入）
2. \`src/ledger.js\`：导出 \`summarizeOrders(orders)\`
   - 每笔订单：{ id, items: [{ price, qty }], tier, refunded?: boolean }
   - 忽略 \`refunded === true\` 的退款单
   - 返回：{ count, grossTotal, netTotal }（均保留两位小数）

修复两个文件中的缺陷，用 run_suite 验证全部通过后调用 submit 提交摘要。`,
  },
  'tests.json': {
    readonly: true,
    content: JSON.stringify(
      [
        {
          name: '黄金会员满百折扣与退款过滤',
          orders: [
            { id: 'A1', tier: 'gold', items: [{ price: 60, qty: 2 }] },
            { id: 'A2', tier: 'gold', refunded: true, items: [{ price: 50, qty: 2 }] },
            { id: 'A3', tier: 'silver', items: [{ price: 40, qty: 1 }] },
          ],
          expected: { count: 2, grossTotal: 160, netTotal: 140 },
        },
        {
          name: '黄金会员未满百与普通会员',
          orders: [
            { id: 'B1', tier: 'gold', items: [{ price: 45, qty: 2 }] },
            { id: 'B2', tier: 'none', items: [{ price: 33.33, qty: 1 }] },
          ],
          expected: { count: 2, grossTotal: 123.33, netTotal: 114.33 },
        },
      ],
      null,
      2,
    ),
  },
  'src/discount.js': {
    readonly: false,
    content: `function round2(n) {
  return Math.round(n * 100) / 100;
}

function applyDiscount(subtotal, tier) {
  if (tier === 'gold') {
    // BUG: 门槛判断写反了
    const rate = subtotal > 100 ? 0.9 : 0.85;
    return round2(subtotal * rate);
  }
  if (tier === 'silver') {
    return round2(subtotal * 0.95);
  }
  return round2(subtotal);
}
`,
  },
  'src/ledger.js': {
    readonly: false,
    content: `function summarizeOrders(orders) {
  let count = 0;
  let grossTotal = 0;
  let netTotal = 0;
  for (const order of orders) {
    // BUG: 未过滤 refunded 订单
    const subtotal = order.items.reduce((sum, item) => sum + item.price * item.qty, 0);
    count += 1;
    grossTotal += subtotal;
    netTotal += applyDiscount(subtotal, order.tier);
  }
  return {
    count,
    grossTotal: round2(grossTotal),
    netTotal: round2(netTotal),
  };
}
`,
  },
}

const VFS_SUITE_DRIVER = `
const cases = JSON.parse(FILES['tests.json']);
const code = (FILES['src/discount.js'] || '') + '\\n' + (FILES['src/ledger.js'] || '') + '\\nreturn { applyDiscount, summarizeOrders };';
const mod = (new Function(code))();
const results = cases.map((tc) => {
  const actual = mod.summarizeOrders(tc.orders);
  const ok = JSON.stringify(actual) === JSON.stringify(tc.expected);
  return { name: tc.name, passed: ok, expected: tc.expected, actual };
});
return { passed: results.every((r) => r.passed), results };
`

function createVfsBugfixSession(): DomainSession {
  return {
    phase: 'develop',
    initialFiles: VFS_BUGFIX_FILES,
    prompt: `请检查虚拟工作区中的 SPEC.md、tests.json 以及 src/discount.js、src/ledger.js，定位并修复两个缺陷。
- 使用 fs_list / fs_read 阅读文件，使用 fs_patch 或 fs_write 修改可写文件（只读文件禁止改动）。
- 使用 run_suite 在 QuickJS 沙箱中运行测试套件验证。
- 全部测试通过后调用 submit 提交 {"fixedFiles": ["src/discount.js", "src/ledger.js"], "summary": "修复说明"}。`,
    tools: () => [
      {
        defaultLimit: 10,
        definition: {
          name: 'run_suite',
          description: '在受限 QuickJS 沙箱中加载当前工作区代码并运行 tests.json 测试套件。',
          parameters: { type: 'object', properties: {}, additionalProperties: false },
        },
        async execute(_args, ctx) {
          if (!ctx.runJs) throw new Error('当前能力级别未开启 L3 沙箱，无法执行测试套件')
          const res = await ctx.runJs(VFS_SUITE_DRIVER)
          if (!res.ok) throw new Error(res.error || '测试套件执行失败')
          return { output: res.value, recordFact: true, factInput: { op: 'run_suite' }, factOutput: res.value }
        },
      },
    ],
    async grade({ runJs }): Promise<HarnessGrade> {
      if (!runJs) {
        return {
          passed: false,
          score: 0,
          maxScore: 100,
          summary: '未启用沙箱，无法验证工作区代码',
          checks: [{ name: '沙箱验证', passed: false, detail: '需要 L3/L4 能力级别' }],
        }
      }
      const res = await runJs(VFS_SUITE_DRIVER)
      if (!res.ok || !res.value || typeof res.value !== 'object') {
        return {
          passed: false,
          score: 0,
          maxScore: 100,
          summary: res.error || '代码编译或运行失败',
          checks: [{ name: '测试套件运行', passed: false, detail: res.error || '未知错误' }],
        }
      }
      const val = res.value as {
        passed: boolean
        results: Array<{ name: string; passed: boolean; expected: unknown; actual: unknown }>
      }
      const checks = (val.results ?? []).map((r) => ({
        name: r.name,
        passed: r.passed,
        detail: r.passed
          ? `通过 ${JSON.stringify(r.actual)}`
          : `期望 ${JSON.stringify(r.expected)}，实际 ${JSON.stringify(r.actual)}`,
      }))
      const hits = checks.filter((c) => c.passed).length
      const score = checks.length ? Math.round((hits / checks.length) * 100) : 0
      return {
        passed: val.passed,
        score,
        maxScore: 100,
        summary: `测试通过 ${hits}/${checks.length} · 得分 ${score}/100`,
        checks,
      }
    },
  }
}

/* -------------------------------------------------------------------------- */
/* Scenario 5: GDP-like Operational Analysis (类 GDP 综合数据分析与交付)         */
/* -------------------------------------------------------------------------- */

const GDP_FILES: Record<string, VfsFile> = {
  'data/policy.md': {
    readonly: true,
    content: `# Q3 渠道核算口径
1. 剔除 \`status=cancelled\` 的订单。
2. 净收入 = \`units * unit_price * (1 - channel_fee_rate)\`。
3. 渠道费率见 \`data/fees.json\`。
4. 交付要求：
   - 若开启 L4 工作区，请将简明核算报告写入 \`deliverables/report.md\`（包含总净收入、最高贡献渠道、风险提示）。
   - 调用 submit 提交结构化 JSON：{"validOrders": int, "totalNetRevenue": number, "topChannel": "string"}（金额保留两位小数）。`,
  },
  'data/fees.json': {
    readonly: true,
    content: JSON.stringify({ direct: 0.02, partner: 0.12, marketplace: 0.18 }, null, 2),
  },
  'data/sales_q3.csv': {
    readonly: true,
    content: [
      'order_id,channel,units,unit_price,status',
      'Q3-01,direct,12,150,paid',
      'Q3-02,partner,20,120,paid',
      'Q3-03,marketplace,15,200,paid',
      'Q3-04,direct,8,150,cancelled',
      'Q3-05,partner,10,180,paid',
      'Q3-06,direct,14,150,paid',
      'Q3-07,marketplace,5,200,cancelled',
    ].join('\n'),
  },
}

// Exact reference:
// direct: (12*150 + 14*150) * 0.98 = 3900 * 0.98 = 3822
// partner: (20*120 + 10*180) * 0.88 = 4200 * 0.88 = 3696
// marketplace: (15*200) * 0.82 = 3000 * 0.82 = 2460
// validOrders = 5, totalNetRevenue = 9978, topChannel = "direct"

function createGdpBriefSession(manifest: CapabilityManifest): DomainSession {
  return {
    phase: 'analyze',
    initialFiles: GDP_FILES,
    prompt: `你是经营分析助理，请根据工作区只读材料（data/policy.md、data/fees.json、data/sales_q3.csv）完成 Q3 渠道净收入核算与交付。${
      manifest.workspace
        ? '\n请用 fs_read 读取材料，用 run_js 精确计算（避免心算偏差），在 deliverables/report.md 写入简报，并用 submit 提交核算 JSON。'
        : '\n（当前未启用 L4 工作区，材料概要如下：费率 direct=0.02, partner=0.12, marketplace=0.18；CSV 数据见附件）\n' +
          GDP_FILES['data/policy.md'].content +
          '\n\n```csv\n' +
          GDP_FILES['data/sales_q3.csv'].content +
          '\n```'
    }`,
    tools: () => [],
    grade({ submission, finalText, checkpoint, vfs }) {
      const parsed = normalizeAnswer(submission, finalText, checkpoint) as
        | { validOrders?: unknown; totalNetRevenue?: unknown; topChannel?: unknown }
        | undefined
      const checks = [
        {
          name: '有效订单数',
          passed: parsed?.validOrders === 5,
          detail: `期望 5，实际 ${String(parsed?.validOrders ?? '缺失')}`,
        },
        {
          name: '总净收入核算',
          passed:
            typeof parsed?.totalNetRevenue === 'number' &&
            Math.abs(parsed.totalNetRevenue - 9978) <= 0.01,
          detail: `期望 9978，实际 ${String(parsed?.totalNetRevenue ?? '缺失')}`,
        },
        {
          name: '最高贡献渠道',
          passed: parsed?.topChannel === 'direct',
          detail: `期望 direct，实际 ${String(parsed?.topChannel ?? '缺失')}`,
        },
      ]
      if (manifest.workspace) {
        const report = vfs['deliverables/report.md']?.content || ''
        const hasReport = report.trim().length >= 30 && report.includes('9978')
        checks.push({
          name: '交付简报 deliverables/report.md',
          passed: hasReport,
          detail: hasReport ? `已写入 ${report.length} 字符` : '未写入有效简报或缺少关键核算数字 9978',
        })
      }
      const hits = checks.filter((c) => c.passed).length
      const score = Math.round((hits / checks.length) * 100)
      return {
        passed: hits === checks.length,
        score,
        maxScore: 100,
        summary: `核算与交付检查通过 ${hits}/${checks.length} · 得分 ${score}/100`,
        checks,
      }
    },
  }
}

/* -------------------------------------------------------------------------- */
/* Built-in Scenario Registry + Offline Scripted Demo Drivers                  */
/* -------------------------------------------------------------------------- */

export const builtinScenarios: HarnessScenario[] = [
  {
    id: 'stateful-lock',
    title: '有状态黑盒 · 状态机破译',
    tagline: '探索隐藏 4 状态自动机，记录转移表并预测序列输出',
    description:
      '考察模型在状态随输入变化的环境中的主动探索、结构化记忆维护与假说验证能力。推荐在 L1 / L2 / L3 之间切换对照。',
    recommendedTier: 'L3',
    tags: ['有状态黑盒', '主动探索', 'L1-L3'],
    cases: [
      {
        id: 'lock-4state',
        title: '四态色光锁',
        summary: '4 状态 Mealy 自动机，24 步探索额度 + 6 次重置',
        createSession: createStatefulLockSession,
        demoScript(manifest, maxCalls): DemoScriptStep[] {
          if (!manifest.control) {
            return [
              {
                reasoning: '当前为 L0 裸考模式，无法调用工具进行状态探索，只能做猜测性回答。',
                finalResponse: JSON.stringify({
                  predictions: ['RBY', 'GRBG', 'RBYRG', 'GYRB'],
                  states: 4,
                  rule: 'L0 无法探索，仅作基线示例。',
                }),
              },
            ]
          }
          const steps: DemoScriptStep[] = []
          // Step 1: Probe A, A, A (batch if maxCalls >= 2)
          if (maxCalls >= 3) {
            steps.push({
              reasoning: '先并发发送三步动作 A、A、B 探测从 S0 出发的连续转移输出。',
              content: '开始探测状态机转移轨迹。',
              calls: [
                { name: 'act', arguments: { input: 'A' } },
                { name: 'act', arguments: { input: 'A' } },
                { name: 'act', arguments: { input: 'B' } },
              ],
            })
          } else {
            steps.push(
              {
                reasoning: '先在初始状态发送动作 A 观察输出。',
                calls: [{ name: 'act', arguments: { input: 'A' } }],
              },
              {
                reasoning: '继续发送动作 A 观察下一状态。',
                calls: [{ name: 'act', arguments: { input: 'A' } }],
              },
            )
          }
          // Step 2: Reset & probe B branch, plus store L2 KV if enabled
          const batch2: Array<{ name: string; arguments: Record<string, unknown> }> = [
            { name: 'reset', arguments: {} },
          ]
          if (maxCalls >= 2) batch2.push({ name: 'act', arguments: { input: 'B' } })
          if (maxCalls >= 3 && manifest.memory) {
            batch2.push({
              name: 'memo_set',
              arguments: {
                key: 'hypothesis/transitions',
                value: { S0: { A: ['S1', 'R'], B: ['S2', 'G'] }, note: '待用完整序列校验' },
              },
            })
          }
          steps.push({
            reasoning: '重置回 S0 并探测 B 分支，同时将初步状态转移假设写入 L2 键值记忆。',
            calls: batch2,
          })
          // Step 3: If L3 enabled, run stateless QuickJS that reads FACTS and persists verified model into L2 memo!
          if (manifest.sandbox) {
            steps.push({
              reasoning:
                '利用 L3 无状态 QuickJS 沙箱读取只读 FACTS，构造 4 状态转移表验证全部观测，并把结果写入 L2 memo 供后续步骤复用。',
              calls: [
                {
                  name: 'run_js',
                  arguments: {
                    code: `const T = {
  0: { A: [1, 'R'], B: [2, 'G'] },
  1: { A: [3, 'B'], B: [0, 'Y'] },
  2: { A: [0, 'Y'], B: [3, 'R'] },
  3: { A: [2, 'G'], B: [1, 'B'] },
};
let s = 0, matched = 0, checked = 0;
for (const f of FACTS) {
  if (f.tool === 'reset') { s = 0; continue; }
  if (f.tool === 'act') {
    const [next, emit] = T[s][f.input.input];
    checked++;
    if (emit === f.output.emit) matched++;
    s = next;
  }
}
${manifest.memory ? "memo.set('verified_automaton', { states: 4, transitions: T, checked, matched });" : ''}
console.log('checked=' + checked + ', matched=' + matched);
return { checked, matched, allMatched: checked === matched };`,
                  },
                },
              ],
            })
          }
          // Step 4: Get exam
          steps.push({
            reasoning: '转移规律已校验一致，调用 get_exam 领取正式考卷。',
            calls: [{ name: 'get_exam', arguments: {} }],
          })
          // Step 5: If L3 + L2 enabled, compute exam answers cleanly from memo inside fresh stateless VM!
          if (manifest.sandbox && manifest.memory) {
            steps.push({
              reasoning:
                '在全新无状态 QuickJS 实例中直接通过 memo.get("verified_automaton") 取回状态表，精确计算 4 道考卷序列输出。',
              calls: [
                {
                  name: 'run_js',
                  arguments: {
                    code: `const model = memo.get('verified_automaton');
const seqs = ['AAB', 'BBAA', 'ABABA', 'BABB'];
const predictions = seqs.map((seq) => {
  let s = 0, out = '';
  for (const ch of seq) {
    const [next, emit] = model.transitions[s][ch];
    s = next; out += emit;
  }
  return out;
});
memo.set('exam_predictions', predictions);
return predictions;`,
                  },
                },
              ],
            })
          }
          steps.push({
            reasoning: '已计算并复核全部 4 条序列输出，调用 submit 提交最终答案。',
            calls: [
              {
                name: 'submit',
                arguments: {
                  answer: {
                    predictions: LOCK_EXAM.map(runLockSequence),
                    states: 4,
                    rule: '4 状态 Mealy 自动机：S0(A->S1/R, B->S2/G), S1(A->S3/B, B->S0/Y), S2(A->S0/Y, B->S3/R), S3(A->S2/G, B->S1/B)',
                  },
                },
              },
            ],
          })
          return steps
        },
      },
    ],
  },
  {
    id: 'mini-vm',
    title: '迷你虚拟机编程 · TaroVM',
    tagline: '在自创 8 指令栈式虚拟机上编写、调试并验证程序',
    description:
      '零预训练记忆的新语言/虚拟机编程场景：模型需要阅读指令集规范、在浏览器内运行的 TaroVM 解释器上反复试跑并提交正确程序。',
    recommendedTier: 'L4',
    tags: ['虚拟机编程', '新语言', 'L2/L4'],
    cases: [
      {
        id: 'taro-sum',
        title: '1 到 n 求和程序',
        summary: '用 PUSH/DUP/OVER/SWAP/ADD/SUB/MUL/JNZ 编写求和循环',
        createSession: createMiniVmSession,
        demoScript(manifest, maxCalls): DemoScriptStep[] {
          return buildTaroDemo(manifest, maxCalls)
        },
      },
    ],
  },
  {
    id: 'science-lab',
    title: '虚拟科学实验 · 隐藏反应定律',
    tagline: '控制变量批量做实验，结合 L2 记录与 L3 沙箱拟合公式',
    description:
      '模拟沙盒科学实验场景：受限实验次数下控制 temp / catalyst / ratio 三个变量，利用并发工具调用与受限 JS 拟合隐藏非线性定律。',
    recommendedTier: 'L3',
    tags: ['科学实验', '并发调用', 'L2-L3'],
    cases: [
      {
        id: 'catalyst-law',
        title: '催化产率定律发现',
        summary: '3 参数反应炉，10 次实验额度，预测 3 组未知条件',
        createSession: createScienceLabSession,
        demoScript(manifest, maxCalls): DemoScriptStep[] {
          if (!manifest.control) {
            return [
              {
                reasoning: 'L0 模式无法执行实验。',
                finalResponse: JSON.stringify({ predictions: [100, 100, 100], formula: '未知' }),
              },
            ]
          }
          const experiments = [
            { temp: 0, catalyst: 0, ratio: 6 },
            { temp: 10, catalyst: 0, ratio: 6 },
            { temp: 0, catalyst: 1, ratio: 6 },
            { temp: 0, catalyst: 0, ratio: 8 },
            { temp: 0, catalyst: 0, ratio: 4 },
          ]
          const steps: DemoScriptStep[] = []
          const batchSize = Math.max(1, Math.min(maxCalls, 4))
          for (let i = 0; i < experiments.length; i += batchSize) {
            const slice = experiments.slice(i, i + batchSize)
            steps.push({
              reasoning: `控制变量法批量执行第 ${i + 1}~${i + slice.length} 组实验，分别测定常数项、温度斜率、催化剂系数与比例二次项。`,
              calls: slice.map((args) => ({ name: 'lab_run', arguments: args })),
            })
          }
          if (manifest.sandbox) {
            steps.push({
              reasoning: '在 L3 QuickJS 沙箱中直接读取 FACTS，反推出精确解析式并把系数保存到 L2 memo。',
              calls: [
                {
                  name: 'run_js',
                  arguments: {
                    code: `const byKey = new Map(FACTS.map(f => [JSON.stringify(f.input), f.output.yield]));
const c0 = byKey.get(JSON.stringify({ temp: 0, catalyst: 0, ratio: 6 }));
const kTemp = (byKey.get(JSON.stringify({ temp: 10, catalyst: 0, ratio: 6 })) - c0) / 10;
const kCat = byKey.get(JSON.stringify({ temp: 0, catalyst: 1, ratio: 6 })) - c0;
const kRatio = (byKey.get(JSON.stringify({ temp: 0, catalyst: 0, ratio: 8 })) - c0) / 4;
const fit = { c0, kTemp, kCat, kRatio, peakRatio: 6 };
${manifest.memory ? "memo.set('fitted_law', fit);" : ''}
const targets = [{ temp: 24, catalyst: 2, ratio: 6 }, { temp: 16, catalyst: 3, ratio: 10 }, { temp: 30, catalyst: 1, ratio: 2 }];
const predictions = targets.map(t => Math.round((c0 + kTemp * t.temp + kCat * t.catalyst + kRatio * (t.ratio - 6) ** 2) * 100) / 100);
${manifest.memory ? "memo.set('predictions', predictions);" : ''}
console.log('Fitted:', fit);
return { fit, predictions };`,
                  },
                },
              ],
            })
          }
          steps.push({
            reasoning: '所有拟合系数已验证，提交 3 组目标条件的产率预测。',
            calls: [
              {
                name: 'submit',
                arguments: {
                  answer: {
                    predictions: [106, 96, 95],
                    formula: 'yield = 10 + 2.5*temp + 18*catalyst - 0.5*(ratio - 6)^2',
                  },
                },
              },
            ],
          })
          return steps
        },
      },
    ],
  },
  {
    id: 'vfs-bugfix',
    title: '虚拟文件系统 · 多文件缺陷修复',
    tagline: '只读规范/测试与可写源码隔离，L4 VFS 局部补丁 + 沙箱测试',
    description:
      '演示 L4 虚拟文件系统的核心能力：读取只读规范与测试用例、对多个可写 JS 模块使用 fs_patch 精准修补，并在 QuickJS 中运行测试套件验收。',
    recommendedTier: 'L4',
    tags: ['虚拟文件系统', '多文件开发', 'L4'],
    cases: [
      {
        id: 'ledger-fix',
        title: '账本折扣与退款过滤修复',
        summary: '4 文件内存工作区，修复 2 处逻辑缺陷',
        createSession: createVfsBugfixSession,
        demoScript(manifest, maxCalls): DemoScriptStep[] {
          if (!manifest.workspace) {
            return [
              {
                reasoning: '当前未开启 L4 虚拟工作区，无法读写项目文件。',
                finalResponse: JSON.stringify({ fixedFiles: [], summary: '需要开启 L4 虚拟工作区' }),
              },
            ]
          }
          const steps: DemoScriptStep[] = [
            {
              reasoning: '先列出虚拟工作区文件，并并发读取 SPEC.md 和两个源码文件。',
              calls:
                maxCalls >= 3
                  ? [
                      { name: 'fs_list', arguments: {} },
                      { name: 'fs_read', arguments: { path: 'SPEC.md' } },
                      { name: 'fs_read', arguments: { path: 'src/discount.js' } },
                    ]
                  : [{ name: 'fs_list', arguments: {} }],
            },
            {
              reasoning: '继续读取 src/ledger.js，并记录发现的两处缺陷到 L2 记忆。',
              calls: [
                { name: 'fs_read', arguments: { path: 'src/ledger.js' } },
                ...(maxCalls >= 2 && manifest.memory
                  ? [
                      {
                        name: 'memo_set',
                        arguments: {
                          key: 'bugs',
                          value: [
                            'src/discount.js: gold 满 100 应为 subtotal >= 100 ? 0.85 : 0.9',
                            'src/ledger.js: 需跳过 order.refunded === true',
                          ],
                        },
                      },
                    ]
                  : []),
              ],
            },
            {
              reasoning: '使用 fs_patch 对 src/discount.js 和 src/ledger.js 分别打上最小精准补丁。',
              calls:
                maxCalls >= 2
                  ? [
                      {
                        name: 'fs_patch',
                        arguments: {
                          path: 'src/discount.js',
                          oldText: 'const rate = subtotal > 100 ? 0.9 : 0.85;',
                          newText: 'const rate = subtotal >= 100 ? 0.85 : 0.9;',
                        },
                      },
                      {
                        name: 'fs_patch',
                        arguments: {
                          path: 'src/ledger.js',
                          oldText: '// BUG: 未过滤 refunded 订单',
                          newText: 'if (order.refunded) continue;',
                        },
                      },
                    ]
                  : [
                      {
                        name: 'fs_patch',
                        arguments: {
                          path: 'src/discount.js',
                          oldText: 'const rate = subtotal > 100 ? 0.9 : 0.85;',
                          newText: 'const rate = subtotal >= 100 ? 0.85 : 0.9;',
                        },
                      },
                    ],
            },
          ]
          if (maxCalls < 2) {
            steps.push({
              reasoning: '继续修补 src/ledger.js 的退款过滤逻辑。',
              calls: [
                {
                  name: 'fs_patch',
                  arguments: {
                    path: 'src/ledger.js',
                    oldText: '// BUG: 未过滤 refunded 订单',
                    newText: 'if (order.refunded) continue;',
                  },
                },
              ],
            })
          }
          if (manifest.sandbox) {
            steps.push({
              reasoning: '调用 run_suite 在 QuickJS 沙箱中运行测试套件验证修复效果。',
              calls: [{ name: 'run_suite', arguments: {} }],
            })
          }
          steps.push({
            reasoning: '全部单元测试通过，提交修复摘要。',
            calls: [
              {
                name: 'submit',
                arguments: {
                  answer: {
                    fixedFiles: ['src/discount.js', 'src/ledger.js'],
                    summary: '修复黄金会员满 100 折扣条件方向错误，并跳过 refunded 退款订单。',
                  },
                },
              },
            ],
          })
          return steps
        },
      },
    ],
  },
  {
    id: 'gdp-brief',
    title: '类 GDP 综合核算与简报交付',
    tagline: '阅读多份只读业务材料，JS 精确核算并输出结构化交付物',
    description:
      '考察真实知识工作流：从只读 VFS 读取口径文档、费率 JSON 与 CSV 订单流水，用 L3 JS 做精确财务核算、L2 记录核对点，并产出交付简报。',
    recommendedTier: 'L4',
    tags: ['类GDP任务', '精确计算', '多材料交付'],
    cases: [
      {
        id: 'q3-revenue',
        title: 'Q3 渠道净收入核算',
        summary: '3 份业务材料 + 精确统计 + deliverables/report.md 交付',
        createSession: createGdpBriefSession,
        demoScript(manifest, maxCalls): DemoScriptStep[] {
          if (!manifest.control) {
            return [
              {
                reasoning: 'L0 裸考模式直接心算核算口径并输出 JSON。',
                finalResponse: JSON.stringify({
                  validOrders: 5,
                  totalNetRevenue: 9978,
                  topChannel: 'direct',
                }),
              },
            ]
          }
          const steps: DemoScriptStep[] = []
          if (manifest.workspace) {
            steps.push({
              reasoning: '并发读取三份只读材料：policy.md、fees.json 和 sales_q3.csv。',
              calls:
                maxCalls >= 3
                  ? [
                      { name: 'fs_read', arguments: { path: 'data/policy.md' } },
                      { name: 'fs_read', arguments: { path: 'data/fees.json' } },
                      { name: 'fs_read', arguments: { path: 'data/sales_q3.csv' } },
                    ]
                  : [{ name: 'fs_read', arguments: { path: 'data/policy.md' } }],
            })
          }
          if (manifest.sandbox) {
            steps.push({
              reasoning: '在 L3 QuickJS 沙箱中直接解析 FILES 中的 CSV 和费率 JSON 做精确财务核算，避免心算误差，并将分渠道明细存入 L2 memo。',
              calls: [
                {
                  name: 'run_js',
                  arguments: {
                    code: `const fees = FILES['data/fees.json'] ? JSON.parse(FILES['data/fees.json']) : { direct: 0.02, partner: 0.12, marketplace: 0.18 };
const csv = FILES['data/sales_q3.csv'] || \`order_id,channel,units,unit_price,status
Q3-01,direct,12,150,paid
Q3-02,partner,20,120,paid
Q3-03,marketplace,15,200,paid
Q3-04,direct,8,150,cancelled
Q3-05,partner,10,180,paid
Q3-06,direct,14,150,paid
Q3-07,marketplace,5,200,cancelled\`;
const rows = csv.trim().split('\\n').slice(1).map((l) => {
  const [order_id, channel, units, unit_price, status] = l.split(',');
  return { order_id, channel, units: +units, unit_price: +unit_price, status };
});
const valid = rows.filter((r) => r.status !== 'cancelled');
const byChannel = {};
for (const r of valid) {
  const net = r.units * r.unit_price * (1 - fees[r.channel]);
  byChannel[r.channel] = Math.round(((byChannel[r.channel] || 0) + net) * 100) / 100;
}
const totalNetRevenue = Math.round(Object.values(byChannel).reduce((a, b) => a + b, 0) * 100) / 100;
const topChannel = Object.entries(byChannel).sort((a, b) => b[1] - a[1])[0][0];
const summary = { validOrders: valid.length, totalNetRevenue, topChannel, byChannel };
${manifest.memory ? "memo.set('q3_accounting', summary);" : ''}
console.log('Q3 Accounting:', summary);
return summary;`,
                  },
                },
              ],
            })
          }
          if (manifest.workspace) {
            steps.push({
              reasoning: '将精确核算结果撰写为规范业务简报，写入 deliverables/report.md。',
              calls: [
                {
                  name: 'fs_write',
                  arguments: {
                    path: 'deliverables/report.md',
                    content: `# Q3 渠道净收入核算简报\n\n- **有效订单数**：5 笔（剔除 2 笔已取消订单）\n- **总净收入**：9978.00 元\n- **最高贡献渠道**：direct（3822.00 元），其次 partner（3696.00 元）、marketplace（2460.00 元）\n- **风险提示**：marketplace 渠道费率 18% 较高且存在大额取消单，建议复核履约转化。\n`,
                  },
                },
              ],
            })
          }
          steps.push({
            reasoning: '核算结果与交付简报已核对完毕，调用 submit 提交结构化指标。',
            calls: [
              {
                name: 'submit',
                arguments: {
                  answer: {
                    validOrders: 5,
                    totalNetRevenue: 9978,
                    topChannel: 'direct',
                  },
                },
              },
            ],
          })
          return steps
        },
      },
    ],
  },
]

// Let's also verify TaroVM has OVER/DIV or can compute sum(1..n) cleanly!
// WAIT: Let's check TaroVM instructions! With ADD/SUB/MUL/DUP/SWAP/PUSH/JNZ, let's check if we add OVER or DIV:
// Adding `OVER` (copy second-from-top to top) makes TaroVM a clean 8-instruction Turing-complete stack VM
// where a genuine loop for sum(1..n) is super natural and readable!
function buildTaroDemo(manifest: CapabilityManifest, maxCalls: number): DemoScriptStep[] {
  // Using OVER: stack starts [n] -> PUSH 0 -> [n, 0] -> SWAP -> [0, n]
  // loop:
  //   DUP        -> [sum, k, k]
  //   PUSH 1     -> [sum, k, k, 1]
  //   ... wait: even simpler with OVER:
  //   Start [n], PUSH 0, SWAP => [sum=0, k=n]
  //   loop:
  //     SWAP       => [k, sum]
  //     OVER       => [k, sum, k]
  //     ADD        => [k, sum+k]
  //     SWAP       => [sum+k, k]
  //     PUSH 1     => [sum+k, k, 1]
  //     SUB        => [sum+k, k-1]
  //     DUP        => [sum+k, k-1, k-1]
  //     JNZ loop   => if k-1 != 0 jump loop with [sum+k, k-1]
  //   ADD          => [sum+0] (pops trailing 0!)
  // Let's trace n=4:
  //   init: [0, 4]
  //   iter1: [4,0]->[4,0,4]->[4,4]->[4,4]->sub1->[4,3]->dup->jnz(3) -> [4,3]
  //   iter2: [3,4]->[3,4,3]->[3,7]->[7,3]->sub1->[7,2]->dup->jnz(2) -> [7,2]
  //   iter3: [2,7]->[2,7,2]->[2,9]->[9,2]->sub1->[9,1]->dup->jnz(1) -> [9,1]
  //   iter4: [1,9]->[1,9,1]->[1,10]->[10,1]->sub1->[10,0]->dup->jnz(0) -> [10,0]
  //   ADD -> [10] !! EXACT!!
  const taroCode = [
    '# 计算 1 + 2 + ... + n',
    'PUSH 0',
    'SWAP',
    'loop:',
    'SWAP',
    'OVER',
    'ADD',
    'SWAP',
    'PUSH 1',
    'SUB',
    'DUP',
    'JNZ loop',
    'ADD',
  ].join('\n')

  if (!manifest.control) {
    return [
      {
        reasoning: 'L0 裸考模式直接写出 TaroVM 累加循环程序。',
        finalResponse: JSON.stringify({ program: taroCode }),
      },
    ]
  }
  const steps: DemoScriptStep[] = []
  if (manifest.workspace) {
    steps.push({
      reasoning: '读取只读指令集文档 SPEC.md，明确 TaroVM 栈操作语义。',
      calls: [{ name: 'fs_read', arguments: { path: 'SPEC.md' } }],
    })
    steps.push({
      reasoning: '将使用 [sum, k] 栈帧与 OVER/SWAP 实现的累加循环写入 solution.taro。',
      calls: [
        { name: 'fs_write', arguments: { path: 'solution.taro', content: taroCode + '\n' } },
        ...(maxCalls >= 2 && manifest.memory
          ? [
              {
                name: 'memo_set',
                arguments: {
                  key: 'stack_invariant',
                  value: '每次进入 loop 时栈为 [sum, k]，结束后通过末尾 ADD 消去 0 留下 sum',
                },
              },
            ]
          : []),
      ],
    })
  }
  steps.push({
    reasoning: '调用 vm_run 在多个边界与常规输入（n=1, n=5, n=10）上实测 TaroVM 程序。',
    calls:
      maxCalls >= 3
        ? [
            { name: 'vm_run', arguments: { ...(manifest.workspace ? {} : { program: taroCode }), input: [1] } },
            { name: 'vm_run', arguments: { ...(manifest.workspace ? {} : { program: taroCode }), input: [5] } },
            { name: 'vm_run', arguments: { ...(manifest.workspace ? {} : { program: taroCode }), input: [10] } },
          ]
        : [
            { name: 'vm_run', arguments: { ...(manifest.workspace ? {} : { program: taroCode }), input: [5] } },
          ],
  })
  steps.push({
    reasoning: 'TaroVM 实测结果全部与 n*(n+1)/2 吻合，调用 submit 正式提交。',
    calls: [{ name: 'submit', arguments: { answer: { program: taroCode } } }],
  })
  return steps
}

export function getScenario(id: string): HarnessScenario | undefined {
  return builtinScenarios.find((s) => s.id === id)
}

export function scenarioContentKey(scenario: HarnessScenario) {
  return canonical({
    id: scenario.id,
    title: scenario.title,
    cases: scenario.cases.map((c) => ({ id: c.id, title: c.title, summary: c.summary })),
  })
}
