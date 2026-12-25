import { canonical } from '@llmbench/common'
import type {
  DemoScriptStep,
  DemoView,
  HarnessConfig,
  SelfTestAssertion,
  ToolCallTrace,
  VfsFile,
} from '../types.ts'

type Capabilities = HarnessConfig['capabilities']
type Calls = NonNullable<DemoScriptStep['calls']>
type Check = NonNullable<DemoScriptStep['check']>

function batch(reasoning: string, calls: Calls, limit: number, check?: Check): DemoScriptStep[] {
  const steps: DemoScriptStep[] = []
  for (let i = 0; i < calls.length; i += limit)
    steps.push({ reasoning, calls: calls.slice(i, i + limit) })
  if (check) steps[steps.length - 1].check = check
  return steps
}

function calls(view: DemoView, name: string) {
  return view.turns.flatMap((turn) => turn.toolCalls).filter((c) => c.name === name)
}

function result<T>(call: ToolCallTrace): T {
  return (call.output as { result: T }).result
}

function results<T>(view: DemoView, name: string) {
  return calls(view, name)
    .filter((c) => c.ok)
    .map((c) => result<T>(c))
}

function scriptValue<T>(view: DemoView) {
  return results<{ value: T }>(view, 'run_js').at(-1)?.value
}

function check(name: string, passed: boolean, detail?: string): SelfTestAssertion {
  return { name, passed: Boolean(passed), ...(detail ? { detail } : {}) }
}

function same(a: unknown, b: unknown) {
  return canonical(a) === canonical(b)
}

function paper<T>(view: DemoView): T {
  const part = view.phase.material?.find((p) => p.type === 'json')
  if (!part) throw new Error('缺少本轮试卷')
  return part.value as T
}

// Number states in order of first discovery so permutations of the same machine are not
// counted as different hypotheses. A reset only changes the current state.
type Table = Record<string, { next: number; emit: string }>[]
type Signal = { input: string; emit: string; step: number; resets: number }

function inferLock(view: DemoView) {
  const observations = view.turns
    .flatMap((t) => t.toolCalls)
    .filter((c) => c.ok && (c.name === 'act' || c.name === 'reset'))
    .map((c) => (c.name === 'reset' ? null : result<Signal>(c)))
  const hypotheses: Table[] = []
  const table: Table = [{}]
  function visit(i: number, state: number) {
    if (hypotheses.length > 1) return
    if (i === observations.length) {
      hypotheses.push(structuredClone(table))
      return
    }
    const signal = observations[i]
    if (!signal) return visit(i + 1, 0)
    const { input, emit } = signal
    const known = table[state][input]
    if (known) {
      if (known.emit === emit) visit(i + 1, known.next)
      return
    }
    for (let next = 0; next < Math.min(4, table.length + 1); next++) {
      const fresh = next === table.length
      if (fresh) table.push({})
      table[state][input] = { next, emit }
      visit(i + 1, next)
      delete table[state][input]
      if (fresh) table.pop()
    }
  }
  visit(0, 0)
  if (hypotheses.length !== 1 || hypotheses[0].some((row) => !row.A || !row.B))
    throw new Error('探测记录不足以唯一确定完整转移表')
  return hypotheses[0]
}

function lockPredictions(model: Table, sequences: string[]) {
  return sequences.map((seq) => {
    let state = 0,
      output = ''
    for (const symbol of seq) {
      const { next, emit } = model[state][symbol]
      state = next
      output += emit
    }
    return output
  })
}

export function lockDemo(caps: Capabilities, limit: number): DemoScriptStep[] {
  // These two probes distinguish all transitions without replaying exam prompts.
  const path = 'BAABBB-AAABBA'
  const probes = Array.from(path, (input) =>
    input === '-' ? { name: 'reset', arguments: {} } : { name: 'act', arguments: { input } },
  )
  const steps = batch(
    '按顺序探测两条路径，中间重置一次。用实际信号筛选相容的四态转移表。',
    probes,
    limit,
    (view) => {
      const observed = results<Signal>(view, 'act')
      const reset = results<{ epoch: number }>(view, 'reset')
      return [
        check(
          '重置前后步号连续且探测顺序正确',
          reset[0]?.epoch === 1 &&
            observed.length === path.length - 1 &&
            observed.every(
              (s, i) =>
                s.step === i + 1 &&
                s.resets === Number(i >= path.indexOf('-')) &&
                s.input === path.replace('-', '')[i],
            ),
        ),
        check(
          '探索时未透露试卷',
          view.turns.every((t) => t.phase === 'explore' && !t.context?.paperId),
        ),
        ...(caps.facts
          ? [
              check(
                '逐条事实与实际信号一致',
                same(
                  view.facts.filter((f) => f.tool === 'act').map((f) => (f.output as Signal).emit),
                  observed.map((s) => s.emit),
                ),
              ),
            ]
          : []),
      ]
    },
  )
  steps.push({
    reasoning: '领取预测序列并确认探索已关闭。',
    calls: [{ name: 'get_exam', arguments: {} }],
    decide(view) {
      if (!view.phase.paperId) return {}
      // Issuance can also mean this is the last turn and no auxiliary tool is available.
      const model = inferLock(view)
      const { sequences } = paper<{ sequences: string[] }>(view)
      return {
        reasoning: '已自动发卷，根据探测记录直接预测试卷序列。',
        calls: undefined,
        answer: { predictions: lockPredictions(model, sequences), states: model.length },
      }
    },
    check(view) {
      const [exam] = results<{ sequences: string[] }>(view, 'get_exam')
      const { sequences } = paper<{ sequences: string[] }>(view)
      return [
        check('领卷后禁用探索工具', view.phase.id === 'exam' && view.phase.tools?.length === 0),
        check(
          '常驻试卷完整且与领卷结果一致',
          !!view.phase.paperId &&
            sequences.length === 4 &&
            (!exam || same(sequences, exam.sequences)),
        ),
      ]
    },
  })
  if (caps.javascript || caps.memory)
    steps.push({
      reasoning: '由探测结果重建转移表，逐条运行新领到的序列。',
      decide(view) {
        const transitions = inferLock(view)
        const model = { states: transitions.length, transitions }
        if (!caps.javascript)
          return {
            calls: [{ name: 'memo_set', arguments: { key: 'verified_automaton', value: model } }],
          }
        const { sequences } = paper<{ sequences: string[] }>(view)
        const code = `const model = ${JSON.stringify(model)};
${caps.memory ? "memo.set('verified_automaton', model);" : ''}
return ${JSON.stringify(sequences)}.map(sequence => {
  let state = 0, signals = '';
  for (const input of sequence) {
    const { next, emit } = model.transitions[state][input];
    state = next;
    signals += emit;
  }
  return signals;
});`
        return { calls: [{ name: 'run_js', arguments: { code } }] }
      },
      check(view) {
        const model = inferLock(view)
        const { sequences } = paper<{ sequences: string[] }>(view)
        return [
          ...(caps.memory
            ? [
                check(
                  '记忆保存了完整转移表',
                  same(
                    (view.memory.verified_automaton as { transitions: Table })?.transitions,
                    model,
                  ),
                ),
              ]
            : []),
          ...(caps.javascript
            ? [
                check(
                  '沙箱与独立回放得到相同信号',
                  same(scriptValue(view), lockPredictions(model, sequences)),
                ),
              ]
            : []),
        ]
      },
    })
  steps.push({
    reasoning: '按试卷顺序提交重建模型产生的信号。',
    decide(view) {
      const model = inferLock(view)
      const { sequences } = paper<{ sequences: string[] }>(view)
      const predictions = caps.javascript ? scriptValue(view) : lockPredictions(model, sequences)
      return { answer: { predictions, states: model.length } }
    },
  })
  return steps
}

type VmRun = { output: number; stack: number[]; steps: number }
export function taroDemo(caps: Capabilities, limit: number): DemoScriptStep[] {
  // At loop entry the stack is [running sum, remaining n].
  const program = [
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
  const inputs = [1, 5, 25]
  const tests = (inline: boolean) =>
    inputs.map((n) => ({
      name: 'vm_run',
      arguments: { input: [n], ...(inline ? { program } : {}) },
    }))
  const verify =
    (path: string): Check =>
    (view) => {
      const runs = results<VmRun>(view, 'vm_run').slice(-inputs.length)
      return inputs.map((n, i) => {
        const expected = (n * (n + 1)) / 2
        const run = runs[i]
        return check(
          path + ' n=' + n,
          run?.output === expected && same(run.stack, [expected]) && run.steps <= 500,
          '期望 ' + expected + '，实际 ' + (run?.output ?? '无结果'),
        )
      })
    }
  const steps = batch(
    '用内联源码验证最小输入、普通输入及允许的最大输入。',
    tests(true),
    limit,
    verify('文本程序'),
  )
  function testedProgram(view: DemoView) {
    for (const run of calls(view, 'vm_run')) {
      const source = (run.parsedArgs as { program?: string })?.program
      if (source && run.ok && result<VmRun>(run).steps > 0) return source
    }
    throw new Error('没有获得可复测的内联程序')
  }
  if (caps.workspace) {
    steps.unshift({
      reasoning: '读取只读指令规范。',
      calls: [{ name: 'fs_read', arguments: { path: 'SPEC.md' } }],
      check: (view) => [
        check(
          '只读指令集包含步数限制',
          view.vfs['SPEC.md']?.readonly && readFiles(view)['SPEC.md']?.includes('500'),
        ),
      ],
    })
    steps.push({
      reasoning: '把刚才试跑的同一份源码写入 solution.taro。',
      decide: (view) => ({
        calls: [
          { name: 'fs_write', arguments: { path: 'solution.taro', content: testedProgram(view) } },
        ],
      }),
      check: (view) => [
        check('落盘内容与内联程序相同', view.vfs['solution.taro']?.content === testedProgram(view)),
      ],
    })
    steps.push(
      ...batch('省略 program，通过文件复测相同输入。', tests(false), limit, (view) => {
        const runs = results<VmRun>(view, 'vm_run')
        return [
          ...verify('文件程序')(view),
          check(
            '文本和文件的栈、结果、步数一致',
            runs.length === inputs.length * 2 &&
              same(runs.slice(0, inputs.length), runs.slice(inputs.length)),
          ),
        ]
      }),
    )
  }
  steps.push({
    reasoning: '交付已试跑的程序，工作区模式只交付文件，由评分器重新读取。',
    decide: (view) => ({ answer: caps.workspace ? {} : { program: testedProgram(view) } }),
  })
  return steps
}

type Point = { temp: number; catalyst: number; ratio: number }
type Observation = Point & { yield: number }

// Finite differences at ratio 4, 6 and 8 interpolate the quadratic term. The other
// two independent probes supply temperature and catalyst slopes, including their sign.
function interpolation({ temp, catalyst, ratio }: Point) {
  const x = ratio - 6,
    t = temp / 10
  return [1 - t - catalyst - (x * x) / 4, t, catalyst, (x * x) / 8 - x / 4, (x * x) / 8 + x / 4]
}
function estimate(view: DemoView) {
  const { targets } = paper<{ targets: Point[] }>(view)
  const observations = results<Observation>(view, 'lab_run')
  return targets.map((target) => {
    const y = interpolation(target).reduce(
      (sum, weight, i) => sum + weight * observations[i].yield,
      0,
    )
    return Math.round(y * 100) / 100
  })
}

export function labDemo(caps: Capabilities, limit: number): DemoScriptStep[] {
  const points = [
    { temp: 0, catalyst: 0, ratio: 6 },
    { temp: 10, catalyst: 0, ratio: 6 },
    { temp: 0, catalyst: 1, ratio: 6 },
    { temp: 0, catalyst: 0, ratio: 4 },
    { temp: 0, catalyst: 0, ratio: 8 },
  ]
  const steps = batch(
    '控制温度与催化剂的变化，在比例中心两侧测量二次项。',
    points.map((args) => ({ name: 'lab_run', arguments: args })),
    limit,
    (view) => {
      const observed = results<Observation>(view, 'lab_run')
      const facts = view.facts.filter((f) => f.tool === 'lab_run')
      return [
        check(
          '实验期间不公开试卷',
          view.turns.every((t) => t.phase === 'experiment' && !t.context?.paperId),
        ),
        check(
          '按序得到五组有效实验数据',
          observed.length === points.length &&
            observed.every(
              ({ yield: y, ...point }, i) => same(point, points[i]) && Number.isFinite(y),
            ),
        ),
        ...(caps.facts
          ? [
              check(
                '事实逐项对应实验条件和产率',
                facts.length === points.length &&
                  facts.every(
                    (f, i) =>
                      same(f.input, points[i]) &&
                      (f.output as Observation).yield === observed[i]?.yield,
                  ),
              ),
            ]
          : []),
      ]
    },
  )
  steps.push({
    reasoning: '结束实验并领取未知预测条件。',
    calls: [{ name: 'get_exam', arguments: {} }],
    decide(view) {
      if (!view.phase.paperId) return {}
      return {
        reasoning: '已自动发卷，根据五组实际观测插值后直接提交。',
        calls: undefined,
        answer: { predictions: estimate(view) },
      }
    },
    check(view) {
      const { targets } = paper<{ targets: Point[] }>(view)
      const seen = results<Observation>(view, 'lab_run')
      const [exam] = results(view, 'get_exam')
      return [
        check(
          '试卷只含三组未测条件',
          targets.length === 3 &&
            targets.every(
              (t) =>
                !seen.some(
                  (s) => s.temp === t.temp && s.catalyst === t.catalyst && s.ratio === t.ratio,
                ),
            ),
        ),
        check(
          '领卷后试卷固定且实验关闭',
          !!view.phase.paperId &&
            (!exam || same({ targets }, exam)) &&
            view.phase.tools?.length === 0,
        ),
      ]
    },
  })
  if (caps.javascript)
    steps.push({
      reasoning: '用五次观测的有限差分插值。逐组计算温度、催化剂和比例对产率的影响。',
      decide(view) {
        const { targets } = paper<{ targets: Point[] }>(view)
        const observations = caps.facts
          ? "FACTS.filter(f => f.tool === 'lab_run').map(f => f.output.yield)"
          : JSON.stringify(results<Observation>(view, 'lab_run').map((r) => r.yield))
        const code = `const yields = ${observations};
const weights = ${JSON.stringify(targets.map(interpolation))};
const predictions = weights.map(row => {
  const estimate = row.reduce((sum, w, i) => sum + w * yields[i], 0);
  return Math.round(estimate * 100) / 100;
});
${caps.memory ? "memo.set('predictions', predictions);" : ''}
return predictions;`
        return { calls: [{ name: 'run_js', arguments: { code } }] }
      },
      check: (view) => [
        check('分析脚本的预测与本轮实验数据吻合', same(scriptValue(view), estimate(view))),
        ...(caps.memory
          ? [check('预测已写入记忆', same(view.memory.predictions, estimate(view)))]
          : []),
      ],
    })
  steps.push({
    reasoning: '提交根据已测产率及试卷计算的三组结果。',
    decide: (view) => ({
      answer: { predictions: caps.javascript ? scriptValue(view) : estimate(view) },
    }),
  })
  return steps
}

type ReadFile = { path: string; content: string; readonly: boolean }
function readFiles(view: DemoView): Record<string, string> {
  return Object.fromEntries(results<ReadFile>(view, 'fs_read').map((f) => [f.path, f.content]))
}
function read(path: string) {
  return { name: 'fs_read', arguments: { path } }
}
type Suite = {
  passed: boolean
  results: Array<{ name: string; passed: boolean; mismatches: string[] }>
}
export function ledgerDemo(_caps: Capabilities, limit: number): DemoScriptStep[] {
  const paths = ['src/discount.js', 'src/ledger.js']
  const steps = batch(
    '核对文件权限，读取规范、测试和两个可写模块。',
    [{ name: 'fs_list', arguments: {} }, ...['SPEC.md', 'tests.json', ...paths].map(read)],
    limit,
    (view) => {
      const [files] = results<ReadFile[]>(view, 'fs_list')
      const contents = readFiles(view)
      return [
        check(
          '规范与用例只读，仅两个模块可写',
          files?.length === 4 &&
            files.every(
              (file) =>
                file.readonly === !paths.includes(file.path) &&
                contents[file.path] === view.vfs[file.path]?.content,
            ),
        ),
      ]
    },
  )
  steps.push({
    reasoning: '先运行未修复版本，确认折扣与退款测试能检出缺陷。',
    calls: [{ name: 'run_suite', arguments: {} }],
    check(view) {
      const [suite] = results<Suite>(view, 'run_suite')
      return [
        check(
          '原始版本确有金额与订单计数错误',
          suite?.passed === false &&
            ['count', 'netTotal'].every((field) =>
              suite.results.some((r) => r.mismatches.includes(field)),
            ),
        ),
      ]
    },
  })
  const fixes = [
    {
      pattern: /const rate = subtotal [^;]+;/,
      replacement: 'const rate = subtotal >= 100 ? 0.85 : 0.9;',
    },
    {
      pattern: /\/\/ BUG: 未过滤 refunded 订单/,
      replacement: 'if (order.refunded === true) continue;',
    },
  ]
  for (let start = 0; start < paths.length; start += limit) {
    const selected = paths.slice(start, start + limit)
    steps.push({
      reasoning: '根据读取到的源码定位唯一匹配，只替换计算折扣和过滤退款的语句。',
      decide(view) {
        const src = readFiles(view)
        return {
          calls: selected.map((path) => {
            const fix = fixes[paths.indexOf(path)]
            const match = src[path]?.match(fix.pattern)
            if (!match) throw new Error('无法在已读源码中匹配补丁 ' + path)
            return {
              name: 'fs_patch',
              arguments: { path, oldText: match[0], newText: fix.replacement },
            }
          }),
        }
      },
      check(view) {
        const src = readFiles(view)
        return selected.map((path) => {
          const fix = fixes[paths.indexOf(path)]
          return check(
            '仅替换预期片段 ' + path,
            view.vfs[path]?.content === src[path]?.replace(fix.pattern, fix.replacement),
          )
        })
      },
    })
  }
  steps.push(
    {
      reasoning: '对修复后的文件复跑同一测试套件，复核满百边界、退款及只读文件。',
      calls: [{ name: 'run_suite', arguments: {} }],
      check(view) {
        const [before, after] = results<Suite>(view, 'run_suite')
        const files = readFiles(view)
        return [
          check(
            '全部边界与退款测试通过',
            after?.passed === true &&
              after.results.length === before?.results.length &&
              after.results.length >= 5 &&
              after.results.every((r) => r.passed && !r.mismatches.length),
          ),
          check(
            '只读规范和用例未变更',
            ['SPEC.md', 'tests.json'].every(
              (p) => view.vfs[p]?.content === files[p] && view.vfs[p]?.readonly,
            ),
          ),
        ]
      },
    },
    {
      reasoning: '提交实际打过补丁的文件清单和复测结果。',
      decide(view) {
        const fixedFiles = results<{ path: string }>(view, 'fs_patch').map((f) => f.path)
        const lastRun = calls(view, 'run_suite').at(-1)
        const suite = lastRun?.ok ? result<Suite>(lastRun) : undefined
        return {
          answer: {
            fixedFiles,
            summary: suite
              ? `修正满百折扣并跳过退款订单，通过 ${suite.results.filter((r) => r.passed).length} 项复测。`
              : '已修改源码，复测未能完成。',
          },
        }
      },
    },
  )
  return steps
}

type Accounts = {
  validOrders: number
  totalNetRevenue: number
  topChannel: string
  byChannel: Record<string, number>
}

function account(files: Record<string, string>): Accounts {
  const fees = JSON.parse(files['data/fees.json']) as Record<string, number>
  const byChannel: Record<string, number> = {}
  let validOrders = 0,
    cents = 0
  for (const row of files['data/sales_q3.csv'].trim().split('\n').slice(1)) {
    const [, channel, units, price, status] = row.split(',')
    if (status === 'cancelled') continue
    const amount = Math.round(Number(units) * Number(price) * (1 - fees[channel]) * 100)
    cents += amount
    validOrders++
    byChannel[channel] = (byChannel[channel] ?? 0) + amount
  }
  for (const channel of Object.keys(byChannel)) byChannel[channel] /= 100
  const topChannel = Object.keys(byChannel).sort((a, b) => byChannel[b] - byChannel[a])[0]
  return { validOrders, totalNetRevenue: cents / 100, topChannel, byChannel }
}

export function accountingDemo(
  caps: Capabilities,
  limit: number,
  materials: Record<string, VfsFile>,
): DemoScriptStep[] {
  const files = Object.fromEntries(
    Object.entries(materials).map(([name, file]) => [name, file.content]),
  )
  const source = (view: DemoView) => (caps.workspace ? readFiles(view) : files)
  const summary = (view: DemoView) => {
    if (!caps.javascript) return account(source(view))
    const value = scriptValue<Accounts>(view)
    if (!value) throw new Error('未获得核算脚本的结果')
    return value
  }
  const steps: DemoScriptStep[] = []
  if (caps.workspace)
    steps.push(
      ...batch(
        '读取只读核算口径、渠道费率和订单流水。',
        Object.keys(files).map(read),
        limit,
        (view) => [
          check(
            '三份材料只读且内容完整',
            Object.entries(files).every(
              ([path, content]) => view.vfs[path]?.readonly && readFiles(view)[path] === content,
            ),
          ),
        ],
      ),
    )
  if (caps.javascript)
    steps.push({
      reasoning: '在沙箱内读取实际材料，过滤取消订单，按分汇总各渠道净收入。',
      calls: [
        {
          name: 'run_js',
          arguments: {
            code: `const files = ${caps.workspace ? 'FILES' : 'ASSETS'};
const fees = JSON.parse(files['data/fees.json']);
const lines = files['data/sales_q3.csv'].trim().split('\\n').slice(1);
const valid = lines.map(line => line.split(',')).filter(row => row[4] !== 'cancelled');
const byChannel = {};
for (const channel of Object.keys(fees)) {
  const cents = valid.filter(row => row[1] === channel)
    .reduce((sum, row) => sum + Math.round(row[2] * row[3] * (1 - fees[channel]) * 100), 0);
  byChannel[channel] = cents / 100;
}
const total = Object.values(byChannel).reduce((sum, amount) => sum + amount, 0);
const top = Object.keys(byChannel).sort((a,b) => byChannel[b] - byChannel[a])[0];
const summary = {validOrders: valid.length, totalNetRevenue: Math.round(total*100)/100, topChannel: top, byChannel};
${caps.memory ? "memo.set('q3_accounting',summary);" : ''}
return summary;`,
          },
        },
      ],
      check(view) {
        const expected = account(source(view))
        return [
          check('脚本各渠道金额与逐笔核算一致', same(scriptValue(view), expected)),
          ...(caps.memory
            ? [check('核算结果写入记忆', same(view.memory.q3_accounting, expected))]
            : []),
        ]
      },
    })
  const path = 'deliverables/report.md'
  if (caps.workspace)
    steps.push({
      reasoning: '根据本轮核算结果生成可选简报，保留风险提示。',
      decide(view) {
        const { validOrders, totalNetRevenue, topChannel, byChannel } = summary(view)
        const content = [
          '# Q3 渠道净收入简报',
          '',
          `有效订单 ${validOrders} 笔，总净收入 ${totalNetRevenue.toFixed(2)} 元。`,
          `贡献最高的渠道为 ${topChannel}，净收入 ${byChannel[topChannel].toFixed(2)} 元。`,
          '风险提示：取消订单已剔除，请复核取消率及渠道费率变化。',
        ].join('\n')
        return { calls: [{ name: 'fs_write', arguments: { path, content } }] }
      },
      check(view) {
        const report = view.vfs[path]?.content
        const computed = account(source(view))
        return [
          check(
            '已交付简报且金额、渠道与核算结果一致',
            !!report &&
              report.includes(computed.totalNetRevenue.toFixed(2)) &&
              report.includes(computed.topChannel) &&
              report.includes('风险'),
          ),
        ]
      },
    })
  steps.push({
    reasoning: '从核算结果提取并提交三个要求的指标。',
    decide(view) {
      const { validOrders, totalNetRevenue, topChannel } = summary(view)
      return { answer: { validOrders, totalNetRevenue, topChannel } }
    },
    check(view) {
      const { validOrders, totalNetRevenue, topChannel, byChannel } = summary(view)
      return [
        check(
          '订单数和净收入有效，最高渠道存在',
          validOrders > 0 &&
            Number.isFinite(totalNetRevenue) &&
            Object.hasOwn(byChannel, topChannel),
        ),
      ]
    },
  })
  return steps
}
