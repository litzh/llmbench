import { parse, type Expression } from 'acorn'
import { ensure } from '@llmbench/common'

// Interpret only musical expressions. A Strudel module also exports controls for
// the REPL itself, so its exports must never become an implicit allowlist.
const combinators = new Set(
  `
  s sound note n freq chord scale voicing transpose ctranspose add sub mul div
  stack cat seq sequence arrange timeCat slowcat fastcat pure mini m silence
  fast slow density sparsity hurry rev palindrome iter iterBack early late
  every firstOf lastOf sometimes rarely often almostNever almostAlways sometimesBy
  jux juxBy off echo echoWith superimpose layer chunk inside outside ply stut
  struct mask euclid euclidRot euclidLegato euclidLegatoRot degrade degradeBy
  gain velocity amp pan speed cut clip legato attack decay sustain release adsr
  lpf lpq hpf hpq bpf bpq cutoff resonance lpenv hpenv lpa lpd lps lpr
  delay delaytime delayfeedback delayt delayfb room roomsize size dry
  vibrato vib vibmod fm fmh fmenv detune distort crush coarse shape drive
  range rangex segment quantize timecat when choose chooseCycles
`
    .trim()
    .split(/\s+/),
)
const signals = new Set(
  'sine sine2 cosine saw saw2 isaw tri tri2 square square2 rand perlin silence'.split(' '),
)
type Scope = Record<string, unknown>
type Evaluate = (core: Scope, locals: Map<string, unknown>) => unknown

function numberOf(expr: Expression): number {
  if (expr.type === 'Literal' && typeof expr.value === 'number' && Number.isFinite(expr.value))
    return expr.value
  if (expr.type === 'UnaryExpression' && (expr.operator === '-' || expr.operator === '+'))
    return (expr.operator === '-' ? -1 : 1) * numberOf(expr.argument)
  if (expr.type === 'BinaryExpression' && expr.left.type !== 'PrivateIdentifier') {
    const a = numberOf(expr.left)
    const b = numberOf(expr.right)
    const value =
      expr.operator === '+'
        ? a + b
        : expr.operator === '-'
          ? a - b
          : expr.operator === '*'
            ? a * b
            : expr.operator === '/'
              ? a / b
              : NaN
    if (Number.isFinite(value)) return value
  }
  throw Error('数值参数仅支持有限数字与加减乘除')
}

// Compile into closures without evaluating any caller-provided JavaScript.
function compile(expr: Expression, names: Set<string>, depth = 0): Evaluate {
  ensure(depth < 64, 'Strudel 表达式嵌套过深')
  const nested = (child: Expression) => compile(child, names, depth + 1)
  switch (expr.type) {
    case 'Literal':
      if (typeof expr.value === 'string' || typeof expr.value === 'boolean') return () => expr.value
    // fall through
    case 'BinaryExpression':
    case 'UnaryExpression': {
      const n = numberOf(expr)
      return () => n
    }
    case 'TemplateLiteral': {
      ensure(!expr.expressions.length, '音符字符串不支持插值')
      return () => expr.quasis[0].value.cooked
    }
    case 'ArrayExpression': {
      const items = expr.elements.map((item) => {
        ensure(item && item.type !== 'SpreadElement', '参数列表不允许空位或展开')
        return nested(item)
      })
      return (core, vars) => items.map((get) => get(core, vars))
    }
    case 'Identifier': {
      const name = expr.name
      if (names.has(name)) return (_, vars) => vars.get(name)
      ensure(signals.has(name) || combinators.has(name), '不支持的 Strudel 名称：' + name)
      return (core) => core[name]
    }
    case 'ArrowFunctionExpression': {
      const param = expr.params[0]
      ensure(
        !expr.async &&
          expr.params.length === 1 &&
          param.type === 'Identifier' &&
          expr.body.type !== 'BlockStatement',
        '仅支持单参数的模式变换表达式',
      )
      const body = compile(expr.body, new Set(names).add(param.name), depth + 1)
      return (core, vars) => (input: unknown) => body(core, new Map(vars).set(param.name, input))
    }
    case 'CallExpression': {
      const fn = expr.callee
      let target: Evaluate | undefined
      let name: string
      if (fn.type === 'Identifier') {
        name = fn.name
      } else {
        ensure(
          fn.type === 'MemberExpression' &&
            !fn.computed &&
            !fn.optional &&
            fn.property.type === 'Identifier' &&
            fn.object.type !== 'Super',
          '只允许直接调用 Strudel 方法',
        )
        name = fn.property.name
        target = nested(fn.object)
      }
      ensure(!expr.optional && combinators.has(name), '不支持的 Strudel 函数：' + name)
      const args = expr.arguments.map((arg) => {
        ensure(arg.type !== 'SpreadElement', '不支持展开参数')
        return nested(arg)
      })
      return (core, vars) => {
        const receiver = target ? target(core, vars) : core
        ensure(receiver && typeof receiver === 'object', '无效的 Strudel 模式')
        const method = (receiver as Scope)[name]
        ensure(typeof method === 'function', '不支持的 Strudel 方法：' + name)
        return Reflect.apply(
          method,
          target ? receiver : undefined,
          args.map((get) => get(core, vars)),
        )
      }
    }
    default:
      throw Error('仅支持 Strudel 音乐表达式')
  }
}

export function parseStrudel(code: string) {
  ensure(code.length <= 16384, '代码原文超过 16 KiB 上限')
  const body = parse(code, { ecmaVersion: 2024 }).body
  const expression = (node?: (typeof body)[number]) => {
    ensure(node?.type === 'ExpressionStatement', '请以 Strudel 模式表达式结束')
    return node.expression
  }
  const last = expression(body.pop())
  let cps: number | undefined
  for (const statement of body) {
    const call = expression(statement)
    ensure(
      call.type === 'CallExpression' &&
        call.callee.type === 'Identifier' &&
        ['setcpm', 'setcps'].includes(call.callee.name) &&
        call.arguments.length === 1 &&
        call.arguments[0].type !== 'SpreadElement',
      '模式前只允许 setcpm 或 setcps',
    )
    cps = numberOf(call.arguments[0]) / (call.callee.name === 'setcpm' ? 60 : 1)
    ensure(cps >= 0.1 && cps <= 4, 'setcps 范围须在 0.1～4 之间')
  }
  const evaluate = compile(last, new Set())
  return { cps, pattern: (core: Scope) => evaluate(core, new Map()) }
}
