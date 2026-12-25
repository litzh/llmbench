import { z } from 'zod'
import { lockDemo, taroDemo, labDemo, ledgerDemo, accountingDemo } from './scenarios/demos.ts'
import type { HarnessConfig, TaskSession, HarnessGrade, HarnessScenario, VfsFile } from './types.ts'

function question(text: string): TaskSession['input'] {
  return { content: [{ type: 'text', text }] }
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

function createStatefulLockSession(): TaskSession {
  let state = 0
  let steps = 0
  let resets = 0
  let examIssued = false
  const maxSteps = 24
  const maxResets = 6

  return {
    get phase(): TaskSession['phase'] {
      return examIssued
        ? {
            id: 'exam',
            tools: [],
            paperId: 'sequences-v1',
            material: [{ type: 'json', value: { sequences: LOCK_EXAM } }],
          }
        : { id: 'explore', submission: 'none' }
    },
    advance({ finalTurn, remaining }) {
      if (finalTurn || remaining('act') === 0) examIssued = true
    },
    answerSchema: z.strictObject({
      predictions: z.array(z.string()).length(4),
      states: z.int().optional(),
      rule: z.string().optional(),
    }),
    input: question(`你面对一个隐藏的确定性有限状态机（Mealy 自动机）。
- 每次从初始状态 S0 出发，可向它输入动作 "A" 或 "B"，状态机会转移到新状态并输出一个信号字符（R / G / B / Y）。
- 探索阶段最多执行 ${maxSteps} 次单步 act，最多调用 ${maxResets} 次 reset（重置回 S0）。
- 当你摸清规律后，调用 get_exam 领取 4 道动作序列预测题（领卷后关闭探索工具）。
- 最终请提交 JSON：{"predictions": ["...", "...", "...", "..."], "states": 4, "rule": "简述状态转移规律"}，其中 predictions 为每个测试序列从 S0 出发产生的完整输出字符串。`),
    tools: [
      {
        defaultLimit: maxSteps,
        name: 'act',
        description: '向隐藏状态机发送一个动作（"A" 或 "B"），推进状态并返回输出信号。',
        parameters: z.strictObject({ input: z.enum(['A', 'B']) }),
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
        defaultLimit: maxResets,
        name: 'reset',
        description: '将状态机重置回初始状态 S0。',
        parameters: z.strictObject({}),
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
        defaultLimit: 1,
        name: 'get_exam',
        description: '领取正式预测考卷并关闭 act/reset 探索工具。',
        parameters: z.strictObject({}),
        execute() {
          examIssued = true
          return {
            output: {
              sequences: LOCK_EXAM,
              message:
                '探索工具已关闭，请按顺序预测每个序列从 S0 出发的完整输出字符串，并按当前交卷协议作答。',
            },
          }
        },
      },
    ],
    grade({ submission }) {
      const parsed = submission as
        { predictions?: unknown; states?: unknown; rule?: unknown } | undefined
      const expected = LOCK_EXAM.map(runLockSequence)
      const preds = Array.isArray(parsed?.predictions) ? parsed.predictions : []
      const checks = expected.map((exp, i) => ({
        name: `序列 ${LOCK_EXAM[i]}`,
        passed: preds[i] === exp,
        detail:
          preds[i] === exp ? `输出 ${exp}` : `期望 ${exp}，实际 ${String(preds[i] ?? '缺失')}`,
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
  if (!ops.length) throw new Error('缺少 TaroVM 指令，请提供 program 或写入 solution.taro')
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
        const a = stack.pop()!,
          b = stack.pop()!
        stack.push(a, b)
        break
      }
      case 'ADD':
      case 'SUB':
      case 'MUL': {
        if (stack.length < 2) throw new Error(`${inst.op} 栈下溢`)
        const b = stack.pop()!,
          a = stack.pop()!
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

function createMiniVmSession(caps: HarnessConfig['capabilities']): TaskSession {
  const initialFiles: Record<string, VfsFile> | undefined = caps.workspace
    ? {
        'SPEC.md': { content: TARO_SPEC, readonly: true },
        'solution.taro': {
          content: '# 在此编写 TaroVM 程序：计算 1 + 2 + ... + n\n',
          readonly: false,
        },
      }
    : undefined

  return {
    phase: { id: 'build' },
    answerSchema: z.strictObject({
      program: caps.workspace ? z.string().trim().min(1).optional() : z.string().trim().min(1),
    }),
    validateSubmission(answer, { vfs }) {
      const code = (answer as { program?: string }).program ?? vfs['solution.taro']?.content
      if (!code?.replace(/#.*$/gm, '').trim()) return '请提交 program 或在工作区写入 solution.taro'
    },
    initialFiles,
    input:
      question(`请用自创极简栈式语言 TaroVM 编写程序：输入栈中仅有单个正整数 n（1 <= n <= 25），输出 1 + 2 + ... + n 的和。
${caps.workspace ? '规范已挂载于只读文件 SPEC.md，可将代码保存在 solution.taro 中。' : '\n' + TARO_SPEC}

你可以用 vm_run 测试自己的 TaroVM 代码。完成后提交 {"program": "完整 TaroVM 源码"}（若开启工作区且未在答案里传 program，也会读取 solution.taro）。`),
    tools: [
      {
        defaultLimit: 12,
        name: 'vm_run',
        description: '在 TaroVM 虚拟机中运行一段代码并返回结果栈与步数。',
        parameters: z.strictObject({ program: z.string().optional(), input: z.array(z.int()) }),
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
    grade({ submission, vfs }) {
      const parsed = submission as { program?: string } | string | undefined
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
          checks: [
            { name: '源码存在', passed: false, detail: '缺少 program 字段或 solution.taro' },
          ],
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

// Up to ten distinct experiments can remove candidates. Always keep three unseen targets.
const LAB_POOL = [
  { temp: 24, catalyst: 2, ratio: 6 },
  { temp: 16, catalyst: 3, ratio: 10 },
  { temp: 30, catalyst: 1, ratio: 2 },
  ...Array.from({ length: 10 }, (_, i) => ({ temp: 5 + 3 * i, catalyst: i % 4, ratio: 1 + i })),
]
type Condition = (typeof LAB_POOL)[number]
const conditionKey = ({ temp, catalyst, ratio }: Condition) => [temp, catalyst, ratio].join('/')

function createScienceLabSession(): TaskSession {
  const measured = new Set<string>()
  let targets: Condition[] | undefined
  function issue() {
    targets ??= LAB_POOL.filter((t) => !measured.has(conditionKey(t))).slice(0, 3)
    return targets
  }
  return {
    get phase(): TaskSession['phase'] {
      return targets
        ? {
            id: 'predict',
            tools: [],
            paperId: 'lab-' + targets.map((t) => LAB_POOL.indexOf(t)).join('-'),
            material: [{ type: 'json', value: { targets } }],
          }
        : { id: 'experiment', submission: 'none' }
    },
    advance({ finalTurn, remaining }) {
      if (finalTurn || !remaining('lab_run')) issue()
    },
    answerSchema: z.strictObject({
      predictions: z.array(z.number()).length(3),
      formula: z.string().optional(),
    }),
    input:
      question(`你在一个虚拟化学反应实验室中，需要通过控制变量实验发现产率公式 yield(temp, catalyst, ratio)。
- 参数范围：temp ∈ [0, 40]，catalyst ∈ {0, 1, 2, 3}，ratio ∈ [0, 12]。
- 最多做 10 次 lab_run 实验。使用 get_exam 结束探索，领取 3 组从未测过的条件。
- 实验次数耗尽或进入最后一轮时自动发卷。发卷后不能继续实验。
- 按试卷中 targets 的顺序预测产率，误差不超过 0.05。提交 JSON {"predictions": [y1, y2, y3], "formula": "可选的公式描述"}。`),
    tools: [
      {
        defaultLimit: 10,
        name: 'lab_run',
        description: '在给定参数下运行一次反应实验，返回精确产率 yield。',
        parameters: z.strictObject({
          temp: z.number().min(0).max(40),
          catalyst: z.int().min(0).max(3),
          ratio: z.number().min(0).max(12),
        }),
        execute(args) {
          const { temp, catalyst, ratio } = args as Condition
          measured.add(conditionKey({ temp, catalyst, ratio }))
          const y = reactionYield(temp, catalyst, ratio)
          return {
            output: { temp, catalyst, ratio, yield: y },
            recordFact: true,
            factInput: { temp, catalyst, ratio },
            factOutput: { yield: y },
          }
        },
      },
      {
        defaultLimit: 1,
        name: 'get_exam',
        description: '结束实验并领取 3 组未测条件，之后只能分析和作答。',
        parameters: z.strictObject({}),
        execute() {
          return { output: { targets: issue() } }
        },
      },
    ],
    grade({ submission }) {
      if (!targets) throw new Error('尚未发放实验试卷')
      const parsed = submission as { predictions?: unknown[]; formula?: string } | undefined
      const preds = Array.isArray(parsed?.predictions) ? parsed.predictions : []
      const checks = targets.map((t, i) => {
        const exp = reactionYield(t.temp, t.catalyst, t.ratio)
        const got = Number(preds[i])
        const ok = Number.isFinite(got) && Math.abs(got - exp) <= 0.05
        return {
          name: `目标 #${i + 1} (${t.temp}, ${t.catalyst}, ${t.ratio})`,
          passed: ok,
          detail: ok
            ? `预测 ${got}（精确值 ${exp}）`
            : `期望 ${exp}，实际 ${String(preds[i] ?? '缺失')}`,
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

修复两个文件中的缺陷，用 run_suite 验证全部通过后提交摘要。`,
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
        {
          name: '黄金会员刚好满百',
          orders: [{ id: 'C1', tier: 'gold', items: [{ price: 25, qty: 4 }] }],
          expected: { count: 1, grossTotal: 100, netTotal: 85 },
        },
        {
          name: '黄金会员离门槛差一分',
          orders: [{ id: 'D1', tier: 'gold', items: [{ price: 99.99, qty: 1 }] }],
          expected: { count: 1, grossTotal: 99.99, netTotal: 89.99 },
        },
        {
          name: '全额退款不计笔数及金额',
          orders: [{ id: 'E1', tier: 'none', refunded: true, items: [{ price: 22, qty: 3 }] }],
          expected: { count: 0, grossTotal: 0, netTotal: 0 },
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
  const mismatches = Object.keys(tc.expected).filter(key => actual?.[key] !== tc.expected[key]);
  return { name: tc.name, passed: !mismatches.length, mismatches, expected: tc.expected, actual };
});
return { passed: results.every((r) => r.passed), results };
`

function createVfsBugfixSession(): TaskSession {
  return {
    phase: { id: 'develop' },
    answerSchema: z.strictObject({ fixedFiles: z.array(z.string()).min(1), summary: z.string() }),
    initialFiles: VFS_BUGFIX_FILES,
    input:
      question(`请检查虚拟工作区中的 SPEC.md、tests.json 以及 src/discount.js、src/ledger.js，定位并修复两个缺陷。
- 使用 fs_list / fs_read 阅读文件，使用 fs_patch 或 fs_write 修改可写文件（只读文件禁止改动）。
- 使用 run_suite 在 QuickJS 沙箱中运行测试套件验证。
- 全部测试通过后提交 {"fixedFiles": ["src/discount.js", "src/ledger.js"], "summary": "修复说明"}。`),
    tools: [
      {
        defaultLimit: 10,
        name: 'run_suite',
        description: '在受限 QuickJS 沙箱中加载当前工作区代码并运行 tests.json 测试套件。',
        parameters: z.strictObject({}),
        usesJs: true,
        async execute(_args, ctx) {
          if (!ctx.runJs) throw new Error('当前阶段未开放 JavaScript，无法运行测试')
          const res = await ctx.runJs(VFS_SUITE_DRIVER)
          if (!res.ok) throw new Error(res.error || '测试套件执行失败')
          return {
            output: res.value,
            recordFact: true,
            factInput: { op: 'run_suite' },
            factOutput: res.value,
          }
        },
      },
    ],
    async grade({ runJs }): Promise<HarnessGrade> {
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
        results: Array<{
          name: string
          passed: boolean
          mismatches: string[]
          expected: unknown
          actual: unknown
        }>
      }
      const checks = (val.results ?? []).map((r) => ({
        name: r.name,
        passed: r.passed,
        detail: r.passed
          ? `通过 ${JSON.stringify(r.actual)}`
          : `${r.mismatches.join('、')} 不匹配。期望 ${JSON.stringify(r.expected)}，实际 ${JSON.stringify(r.actual)}`,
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
   - 可选交付 \`deliverables/report.md\`。如提交报告，须包含总净收入、最高贡献渠道和风险提示。
   - 提交结构化 JSON：{"validOrders": int, "totalNetRevenue": number, "topChannel": "string"}（金额保留两位小数）。`,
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

function createGdpBriefSession(caps: HarnessConfig['capabilities']): TaskSession {
  return {
    phase: { id: 'analyze' },
    answerSchema: z.strictObject({
      validOrders: z.int(),
      totalNetRevenue: z.number(),
      topChannel: z.string(),
    }),
    initialFiles: caps.workspace ? GDP_FILES : undefined,
    input: {
      ...question(`你是经营分析助理，请根据只读材料（data/policy.md、data/fees.json、data/sales_q3.csv）完成 Q3 渠道净收入核算。请提交 JSON，包含 validOrders（有效订单数）、totalNetRevenue（净收入总和）、topChannel（净收入最高的渠道名称）。
${caps.workspace ? '请用 fs_read 读取材料。可另交 deliverables/report.md，报告按口径文档单独检查。' : '材料随题附上，本次只需提交核算 JSON。'}`),
      assets: caps.workspace
        ? undefined
        : Object.entries(GDP_FILES).map(([name, file]) => ({
            name,
            content: file.content,
            model: true,
            javascript: true,
          })),
    },
    tools: [],
    grade({ submission, vfs }) {
      const parsed = submission as
        { validOrders?: unknown; totalNetRevenue?: unknown; topChannel?: unknown } | undefined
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
      const report = vfs['deliverables/report.md']?.content
      if (report !== undefined) {
        const hasReport =
          /(?:^|[^\d.])9,?978(?:\.00?)?(?![\d.])/.test(report) &&
          /\bdirect\b/i.test(report) &&
          /风险/.test(report)
        checks.push({
          name: '交付简报 deliverables/report.md',
          passed: hasReport,
          detail: hasReport
            ? `已写入 ${report.length} 字符`
            : '请核对总净收入、最高贡献渠道及风险提示',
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
        version: '2',
        title: '四态色光锁',
        summary: '4 状态 Mealy 自动机，24 步探索额度 + 6 次重置',
        requirements: {
          tools: ['act', 'reset', 'get_exam'],
          description: '领卷后作答，最后一轮或探索额度耗尽时自动领卷',
        },
        createSession: createStatefulLockSession,
        demoScript: lockDemo,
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
        version: '2',
        title: '1 到 n 求和程序',
        summary: '用 PUSH/DUP/OVER/SWAP/ADD/SUB/MUL/JNZ 编写求和循环',
        requirements: { tools: ['vm_run'] },
        createSession: createMiniVmSession,
        demoScript: taroDemo,
      },
    ],
  },
  {
    id: 'science-lab',
    title: '虚拟科学实验 · 隐藏反应定律',
    tagline: '控制变量批量做实验，结合 L2 记录与 L3 沙箱拟合公式',
    description:
      '模拟沙盒科学实验场景：受限实验次数下控制 temp / catalyst / ratio 三个变量，利用按序工具调用与受限 JS 拟合隐藏非线性定律。',
    recommendedTier: 'L3',
    tags: ['科学实验', '按序调用', 'L2-L3'],
    cases: [
      {
        id: 'catalyst-law',
        version: '2',
        title: '催化产率定律发现',
        summary: '3 参数反应炉，10 次实验额度，预测 3 组未知条件',
        requirements: { tools: ['lab_run', 'get_exam'] },
        createSession: createScienceLabSession,
        demoScript: labDemo,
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
        version: '2',
        title: '账本折扣与退款过滤修复',
        summary: '4 文件内存工作区，修复 2 处逻辑缺陷',
        requirements: {
          tools: ['run_suite'],
          capabilities: ['workspace', 'javascript'],
          minTurns: 2,
          description: '需读写工作区并用 JavaScript 运行测试',
        },
        createSession: createVfsBugfixSession,
        demoScript: ledgerDemo,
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
        version: '2',
        title: 'Q3 渠道净收入核算',
        summary: '3 份只读业务材料，核算必交，deliverables/report.md 可选',
        createSession: createGdpBriefSession,
        demoScript: (caps, maxCalls) => accountingDemo(caps, maxCalls, GDP_FILES),
      },
    ],
  },
]

export function getScenario(id: string): HarnessScenario | undefined {
  return builtinScenarios.find((s) => s.id === id)
}

export { scenarioContentKey } from './records.ts'
