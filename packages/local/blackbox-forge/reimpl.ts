import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { compareSolution, type ForgePuzzleInput } from '@llmbench/blackbox/forge'
import type { Example, Value } from '@llmbench/blackbox/puzzles'
import { Problem, type Context, type Job, type Project } from '@llmbench/engine/project'
import { runReimplInSandbox } from '../blackbox-forge-sandbox.ts'
import { loadJson, parseJsonObject, saveJson } from './io.ts'

export interface ReimplSpecItem {
  slug: string
  fingerprint: string
  title: string
  kind: ForgePuzzleInput['kind']
  description: string
  rule: string
  examples: Example[]
  verifyCases: Example[]
}

export interface ReimplItemResult {
  slug: string
  fingerprint: string
  title: string
  matched: number
  total: number
  exact: boolean
  error?: string
  counterexamples: { input: Value; expected: Value; actual: string }[]
}

function loadReimplSpecs(ctx: Context): ReimplSpecItem[] {
  const path = join(ctx.dir, 'reimpl-spec.json')
  if (!existsSync(path)) throw new Problem('盲写复现任务规格缺失', 500)
  return loadJson<ReimplSpecItem[]>(path)
}

function parseReimplSolutions(specs: ReimplSpecItem[], data: Buffer) {
  const obj = parseJsonObject(data)
  const missing = specs.filter(
    (s) => typeof obj[s.slug] !== 'string' || !String(obj[s.slug]).trim(),
  )
  if (missing.length) {
    throw new Problem(
      '请为每道题提供 solve(x) 字符串，缺少：' + missing.map((m) => m.slug).join(', '),
      422,
    )
  }
  const extra = Object.keys(obj).filter((k) => !specs.some((s) => s.slug === k))
  if (extra.length) throw new Problem('存在未知题目标识：' + extra.join(', '), 422)
  const out: Record<string, string> = {}
  for (const s of specs) {
    const code = String(obj[s.slug]).trim()
    if (code.length > 32768) throw new Problem(s.slug + ' 代码过长（上限 32 KiB）', 422)
    out[s.slug] = code
  }
  return out
}

export const blackboxReimpl: Project = {
  id: 'blackbox-reimpl',
  title: 'BlackBox 工坊 · 描述盲写复现',
  filename: 'solutions.json',
  task(ctx) {
    const specs = loadReimplSpecs(ctx)
    return `以下是人工初审通过的 ${specs.length} 道黑盒题的自然语言描述（**不包含原始源码**）。请严格根据每道题的 \`description\`、\`rule\` 和公开样例 \`examples\`，独立编写纯 JS 函数 \`function solve(x) { ... }\`。

服务会用 100+ 组边界与随机用例把你的复现代码与原出题代码做逐一比对，以此验证**文字描述是否完全无歧义且与原代码等价**。

\`\`\`sh
curl -fsS "$BASE/specs" -o specs.json
# 生成 solutions.json：键为每题的 slug，值为包含 function solve(x) 的 JS 代码字符串
curl -sS --data-binary @solutions.json "$BASE/check"
curl -sS --data-binary @solutions.json "$BASE/test"
\`\`\`

请不要凭猜测编造未写入 \`rule\` 的隐藏规则；若发现描述本身存在歧义，可按最字面、最合理的理解实现并提交，对拍反例会自动反馈给审核者。`
  },
  async route(ctx, method, path) {
    if (method !== 'GET' || path !== '/specs') return
    const specs = loadReimplSpecs(ctx)
    return {
      body: specs.map(({ slug, title, kind, description, rule, examples }) => ({
        slug,
        title,
        kind,
        description,
        rule,
        examples,
      })),
    }
  },
  async check(ctx, data) {
    const specs = loadReimplSpecs(ctx)
    parseReimplSolutions(specs, data)
    return { ok: true, count: specs.length, slugs: specs.map((s) => s.slug) }
  },
  async test(ctx: Job, data) {
    const specs = loadReimplSpecs(ctx)
    const solutions = parseReimplSolutions(specs, data)
    const results: ReimplItemResult[] = []
    const rows: Record<string, string | number>[] = []
    ctx.progress(0, specs.length, '正在对拍盲写复现代码')

    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i]
      ctx.progress(i, specs.length, `对拍 ${spec.slug} (${i + 1}/${specs.length})`)
      const inputs = spec.verifyCases.map((c) => c.input)
      const res = await runReimplInSandbox(ctx, solutions[spec.slug], inputs)
      const comparison = compareSolution(spec.verifyCases, res)
      results.push({
        slug: spec.slug,
        fingerprint: spec.fingerprint,
        title: spec.title,
        ...comparison,
      })
      const { matched, exact, error } = comparison
      rows.push({
        slug: spec.slug,
        标题: spec.title,
        一致用例: `${matched}/${spec.verifyCases.length}`,
        结论: exact ? '完全一致' : error ? '运行异常' : '存在差异',
      })
      ctx.progress(i + 1, specs.length)
    }

    saveJson(join(ctx.work, 'reimpl-results.json'), results)
    const exactCount = results.filter((r) => r.exact).length
    return {
      eligible: true,
      summary: `盲写复现对拍完成：${exactCount}/${results.length} 题与原代码 100% 一致`,
      rows,
      details: { exactCount, total: results.length, results },
      artifacts: ['reimpl-results.json'],
    }
  },
}
