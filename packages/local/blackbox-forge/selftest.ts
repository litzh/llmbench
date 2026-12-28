import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { decode } from '@llmbench/blackbox/protocol'
import {
  MAX_SELFTEST_QUERIES,
  MIN_SELFTEST_INPUTS,
  selftestInstructions,
  requireSelftestInputs,
  scoreSelftest,
  selftestPaper,
  selftestQuery,
  selftestStats,
  type SelftestTrial,
  type SelftestSpec,
} from '@llmbench/blackbox/selftest'
import { Problem, type Context, type Job, type Project } from '@llmbench/engine/project'
import { queryForgePuzzleInSandbox } from '../blackbox-forge-sandbox.ts'
import { gradeProgram } from '../blackbox-judge.ts'
import { digest, loadJson, parseJsonObject, reportForgeError, saveJson } from './io.ts'

export interface SelftestSpecItem extends SelftestSpec {
  slug: string
  fingerprint: string
  reimplSessionId: string
  level: number
  validate: string
  solve: string
}

interface SelftestSessionState {
  trials: Record<string, SelftestTrial>
  locked?: string
  scored?: boolean
}

export interface SelftestItemResult {
  slug: string
  fingerprint: string
  reimplSessionId: string
  title: string
  queries: number
  stats?: ReturnType<typeof selftestStats>
  answersPassed: number
  codePassed: number
  codeError?: string
  solved: boolean
  suggestedLimit?: number
  limitReason?: string
  rule?: string
}

function openSelftest(ctx: Context) {
  const specPath = join(ctx.dir, 'selftest-spec.json')
  if (!existsSync(specPath)) throw new Problem('自测任务规格缺失', 500)
  const specs = loadJson<SelftestSpecItem[]>(specPath)
  const statePath = join(ctx.dir, 'selftest-state.json')
  const state: SelftestSessionState = existsSync(statePath)
    ? loadJson<SelftestSessionState>(statePath)
    : {
        trials: Object.fromEntries(specs.map((s) => [s.slug, { log: [], sealed: false }])),
      }
  const save = () => saveJson(statePath, state)
  if (!existsSync(statePath)) save()
  return { specs, state, save }
}

function selftestPrompt(spec: SelftestSpecItem) {
  return [
    spec.description,
    ...spec.examples.map(
      ({ input, output }) => 'F(' + JSON.stringify(input) + ') = ' + JSON.stringify(output),
    ),
    '',
    selftestInstructions,
  ].join('\n')
}

function selftestSubmission(
  specs: SelftestSpecItem[],
  state: SelftestSessionState,
  data: Buffer,
  final: boolean,
) {
  const obj = parseJsonObject(data)
  if (Object.keys(obj).length !== specs.length || specs.some((s) => !Object.hasOwn(obj, s.slug)))
    throw new Problem('请以全部题目 slug 为键一次提交答卷')
  const unsealed = specs.filter((s) => !state.trials[s.slug].sealed).map((s) => s.slug)
  if (final) {
    if (unsealed.length) throw new Problem('请先领卷后再交卷：' + unsealed.join(', '), 409)
    try {
      for (const spec of specs) requireSelftestInputs(spec, state.trials[spec.slug].log)
    } catch (e) {
      reportForgeError(e, 400)
    }
  }
  const decoded = specs.map((spec) => {
    try {
      return decode(spec, JSON.stringify(obj[spec.slug]))
    } catch {
      throw new Problem(spec.slug + ' 交卷格式无效，需要 answers(4项)、rule 和 solution')
    }
  })
  return { unsealed, decoded }
}

export const blackboxSelftest: Project = {
  id: 'blackbox-selftest',
  title: 'BlackBox 工坊 · 新上下文自测',
  filename: 'answers.json',
  task(ctx) {
    const { specs } = openSelftest(ctx)
    const first = specs[0]?.slug ?? 'slug'
    return `请在全新上下文中独立探索以下 ${specs.length} 道黑盒题的规律并作答。
${selftestInstructions}

探索时提交 id 和 input。验证时另加 prediction，类型与预测输出一致，检查响应的 matched 和实际 output。
每次成功查询消耗一次额度。可用 /status 核对每题进度，stats.distinct 为有效新输入数。下列 ... 需替换为实际 JSON 值。

\`\`\`sh
curl -fsS "$BASE/questions" -o questions.json
# 探索
curl -sS -d '{"id":"${first}","input":...}' "$BASE/query"
# 验证预测
curl -sS -d '{"id":"${first}","input":...,"prediction":...}' "$BASE/query"
# 充分验证后，单独领取本题的 4 个正式输入
curl -sS -d '{"id":"${first}"}' "$BASE/paper"
# 全部领卷并整理 answers.json（以每题 slug 为键，含 answers、rule、solution）：
curl -sS --data-binary @answers.json "$BASE/check"
curl -sS --data-binary @answers.json "$BASE/test"
\`\`\`

每题提交对象格式为 \`{"answers":[4个预测输出],"rule":"一句话规律","solution":"function solve(x) { ... }"}\`。四项预测和程序的 64 个隐藏复测都正确才算解出。正式卷和隐藏复测都排除已查询输入。`
  },
  status(ctx) {
    const { specs, state } = openSelftest(ctx)
    return {
      unlimited: false,
      minDistinctInputs: MIN_SELFTEST_INPUTS,
      maxQueries: MAX_SELFTEST_QUERIES,
      locked: !!state.locked,
      scored: !!state.scored,
      puzzles: specs.map((s) => {
        const t = state.trials[s.slug]
        return {
          id: s.slug,
          title: s.title,
          used: t.log.length,
          stats: selftestStats(s, t.log),
          sealed: t.sealed,
          tests: t.paper?.tests.map((e) => e.input),
        }
      }),
    }
  },
  async route(ctx, method, path, _query, data) {
    const { specs, state, save } = openSelftest(ctx)
    if (method === 'GET' && path === '/questions') {
      return {
        body: {
          unlimited: false,
          minDistinctInputs: MIN_SELFTEST_INPUTS,
          maxQueries: MAX_SELFTEST_QUERIES,
          hint: selftestInstructions,
          puzzles: specs.map((s) => {
            const t = state.trials[s.slug]
            return {
              id: s.slug,
              title: s.title,
              kind: s.kind,
              level: s.level,
              description: s.description,
              examples: s.examples,
              prompt: selftestPrompt(s),
              used: t.log.length,
              stats: selftestStats(s, t.log),
              sealed: t.sealed,
              tests: t.paper?.tests.map((e) => e.input),
            }
          }),
        },
      }
    }
    if (method !== 'POST' || (path !== '/query' && path !== '/paper')) return
    if (state.locked) throw new Problem('已交卷，不能继续查询或领卷', 409)
    const body = parseJsonObject(data)
    const slug = typeof body.id === 'string' ? body.id : ''
    const spec = specs.find((s) => s.slug === slug)
    if (!spec) throw new Problem('未知题目标识：' + slug)
    const trial = state.trials[slug]

    if (path === '/query') {
      const result = await selftestQuery(spec, trial, body, (input) =>
        queryForgePuzzleInSandbox(ctx, { validate: spec.validate, solve: spec.solve, input }),
      ).catch((e) => reportForgeError(e, 400))
      state.trials[slug] = result.trial
      save()
      return { body: { id: slug, ...result.reply } }
    }
    let issued
    try {
      issued = selftestPaper(spec, trial)
    } catch (e) {
      reportForgeError(e, 400)
    }
    if (!trial.sealed) {
      state.trials[slug] = issued
      save()
    }
    return {
      body: { id: slug, used: trial.log.length, tests: issued.paper.tests.map((e) => e.input) },
    }
  },
  async check(ctx, data) {
    const { specs, state } = openSelftest(ctx)
    const { unsealed } = selftestSubmission(specs, state, data, false)
    return { ok: true, count: specs.length, unsealed }
  },
  async test(ctx: Job, data) {
    const { specs, state, save } = openSelftest(ctx)
    const { decoded } = selftestSubmission(specs, state, data, true)
    const commitment = digest(data)
    if (state.scored || (state.locked && state.locked !== commitment))
      throw new Problem('本自测会话已交卷，不能更换答案', 409)
    state.locked = commitment
    save()

    const results: SelftestItemResult[] = []
    const rows: Record<string, string | number>[] = []
    ctx.progress(0, specs.length, '正在判卷与程序复测')
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i]
      const trial = state.trials[s.slug]
      const sub = decoded[i]
      const paper = trial.paper!
      ctx.progress(i, specs.length, `复测 ${s.slug} (${i + 1}/${specs.length})`)
      const code = await gradeProgram(ctx, sub.solution, paper.hidden)
      const score = scoreSelftest(s, trial, sub, code)
      results.push({
        slug: s.slug,
        fingerprint: s.fingerprint,
        reimplSessionId: s.reimplSessionId,
        title: s.title,
        ...score,
      })
      const { stats, answersPassed, solved } = score
      rows.push({
        slug: s.slug,
        标题: s.title,
        查询次数: trial.log.length,
        有效新输入: stats.distinct,
        探索: stats.exploration,
        验证: stats.verification,
        预测命中: stats.matched,
        试题: `${answersPassed}/4`,
        隐藏复测: `${code.passed}/${paper.hidden.length}`,
        结论: solved ? '通过' : '未通过',
        建议额度: score.suggestedLimit ?? '人工复核',
        依据: score.limitReason,
      })
      ctx.progress(i + 1, specs.length)
    }

    state.scored = true
    save()
    saveJson(join(ctx.work, 'selftest-results.json'), results)
    const solvedCount = results.filter((r) => r.solved).length
    const avgQueries = results.length
      ? Number((results.reduce((a, r) => a + r.queries, 0) / results.length).toFixed(1))
      : 0
    return {
      eligible: true,
      summary: `新上下文自测完成：${solvedCount}/${results.length} 题通过，平均查询 ${avgQueries} 次`,
      rows,
      details: { solvedCount, total: results.length, avgQueries, results },
      artifacts: ['selftest-results.json'],
    }
  },
}
