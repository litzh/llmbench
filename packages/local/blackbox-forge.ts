import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { loadBlackbox } from '@llmbench/publishing/blackbox'
import { withBuildLock } from '@llmbench/publishing/lock'
import {
  compareSolution,
  comparisonCases,
  parseForgeBatch,
  validateAgainstExisting,
  verifyForgePuzzle,
  forgeAuthorGuide,
  forgeExampleBatch,
  forgePuzzleSchema,
  normalizeForgeTags,
  renderPuzzleTs,
  type ForgePuzzleInput,
  type VerifiedForgePuzzle,
} from '@llmbench/blackbox/forge'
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
  SelftestConflict,
  type SelftestTrial,
  type SelftestSpec,
} from '@llmbench/blackbox/selftest'
import {
  isSameAuthor,
  puzzleTagLabels,
  type Example,
  type Puzzle,
  type PuzzleAuthor,
  type Value,
} from '@llmbench/blackbox/puzzles'
import {
  queryForgePuzzleInSandbox,
  runReimplInSandbox,
  verifyPuzzleInSandbox,
} from './blackbox-forge-sandbox.ts'
import { gradeProgram } from './blackbox-judge.ts'
import type { Session, Store } from './store.ts'
import { Problem, type Context, type Job, type Project } from '@llmbench/engine/project'

const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

export interface ForgeReviewItem {
  slug: string
  approvedFingerprint?: string
  decision: 'pending' | 'approved' | 'rejected'
  note?: string
  title?: string
  rule?: string
  level?: number
  limit?: number
  tags?: string[]
}

export interface ForgeAdmittedRecord {
  slug: string
  id: string
  file: string
  title: string
  admittedAt: string
  sourceSha256: string
  fingerprint: string
  reimplSessionId: string
  selftestSessionId: string
}

export interface ForgeReviewState {
  submissionSha256: string
  items: Record<string, ForgeReviewItem>
  admitted: ForgeAdmittedRecord[]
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

interface ReimplSpecItem {
  slug: string
  fingerprint: string
  title: string
  kind: ForgePuzzleInput['kind']
  description: string
  rule: string
  examples: Example[]
  verifyCases: Example[]
}

interface SelftestSpecItem extends SelftestSpec {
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

function saveJson(path: string, data: unknown) {
  writeFileSync(path + '.tmp', JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

function loadJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

function parseJsonObject(data: Buffer): Record<string, unknown> {
  try {
    const v = JSON.parse(data.toString())
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
  } catch {}
  throw new Problem('需要 JSON 对象')
}

function reportForgeError(error: unknown, status = 422): never {
  if (error instanceof Problem || (error instanceof Error && error.name === 'AbortError'))
    throw error
  throw new Problem((error as Error).message, error instanceof SelftestConflict ? 409 : status)
}

async function parseBatch(data: Buffer) {
  let raw: unknown
  try {
    raw = JSON.parse(data.toString())
  } catch {
    throw new Problem('提交内容应为合法的 JSON 数组（1～12 道题）', 422)
  }
  const existing = await currentCatalog()
  try {
    const batch = parseForgeBatch(raw)
    validateAgainstExisting(batch, existing)
    return { batch, existing }
  } catch (e) {
    reportForgeError(e)
  }
}

async function currentCatalog() {
  return (await loadBlackbox()).puzzles
}

export const blackboxAuthor: Project = {
  id: 'blackbox-author',
  title: 'BlackBox 工坊 · AI 出题',
  filename: 'puzzles.json',
  options: [
    { id: 'batch-10', title: '标准出题 · 建议 10 题（1～12 题）' },
    { id: 'batch-3', title: '轻量出题 · 建议 3 题（1～12 题）' },
  ],
  task(ctx) {
    const target = ctx.option === 'batch-3' ? 3 : 10
    return `请为 BlackBox 设计 **${target} 道**原创、规律简洁且无歧义的黑盒题，以 JSON 数组提交（允许 1～12 题）。每题包含自然语言描述 \`rule\`、题面 \`description\`、样例、4 道试题、以及纯 JS 实现的 \`validate(x)\`、\`generate(rand)\`、\`solve(x)\`。

后续将按严格流程验收：1) 人工审查你的自然语言 \`rule\` 是否简洁无歧义；2) 遮住源码，仅凭你的 \`rule\` 让 AI 盲写复现并与原代码做 100+ 用例对拍；3) 在全新上下文中自测难度。

\`\`\`sh
curl -fsS "$BASE/guide" -o GUIDE.md
curl -fsS "$BASE/catalog" -o catalog.json
curl -fsS "$BASE/example" -o example.json
# 检查示例格式，然后按 GUIDE.md 编写自己的 puzzles.json
curl -sS --data-binary @puzzles.json "$BASE/check"
curl -sS --data-binary @puzzles.json "$BASE/test"
\`\`\`

请先阅读 \`GUIDE.md\` 和 \`catalog.json\`（避免与现有题库撞题），每批题目尽量覆盖不同机制与交互类型，不要抄袭经典算法原题。`
  },
  async route(_ctx, method, path) {
    if (method !== 'GET') return
    if (path === '/guide') return { body: forgeAuthorGuide(), type: 'text/markdown; charset=utf-8' }
    if (path === '/example') return { body: forgeExampleBatch() }
    if (path === '/catalog') {
      const existing = await currentCatalog()
      return {
        body: existing.map((p) => ({
          id: p.id,
          title: p.title,
          kind: p.kind,
          level: p.level,
          tags: p.tags,
          description: p.description,
        })),
      }
    }
  },
  async check(_ctx, data) {
    const { batch } = await parseBatch(data)
    return {
      ok: true,
      count: batch.length,
      slugs: batch.map((p) => p.slug),
      notice: '静态格式检查通过。请调用 POST /test 在 QuickJS 沙箱中验证代码、用例和去重。',
    }
  },
  async test(ctx: Job, data) {
    const { batch, existing } = await parseBatch(data)
    const verified: VerifiedForgePuzzle[] = []
    const rows: Record<string, string | number>[] = []
    ctx.progress(0, batch.length, '正在沙箱中校验候选黑盒题')
    for (let i = 0; i < batch.length; i++) {
      const item = batch[i]
      ctx.progress(i, batch.length, `校验第 ${i + 1}/${batch.length} 题 · ${item.title}`)
      const puzzle = await verifyForgePuzzle(item, i, existing, (req) =>
        verifyPuzzleInSandbox(ctx, req),
      ).catch((e) => reportForgeError(e))
      verified.push(puzzle)
      const { solveLines, ruleLength, uniqueOutputs } = puzzle.metrics
      rows.push({
        slug: item.slug,
        标题: item.title,
        类型: item.kind,
        难度: item.level,
        额度: item.limit,
        描述字数: ruleLength,
        代码行数: solveLines,
        输出种类: uniqueOutputs,
      })
      ctx.progress(i + 1, batch.length)
    }

    saveJson(join(ctx.work, 'forge-verified.json'), verified)
    const summaryArtifact = verified.map((p) => ({
      slug: p.slug,
      title: p.title,
      kind: p.kind,
      level: p.level,
      limit: p.limit,
      tags: normalizeForgeTags(p.tags),
      rule: p.rule,
      metrics: p.metrics,
      samples: p.examples,
    }))
    saveJson(join(ctx.work, 'summary.json'), summaryArtifact)
    return {
      eligible: true,
      summary: `已通过 ${verified.length} 道候选题的 QuickJS 沙箱校验，冻结后可进入人工审题与盲写复现`,
      rows,
      details: { count: verified.length, slugs: verified.map((p) => p.slug) },
      artifacts: ['summary.json'],
    }
  },
}

// ---------------------------------------------------------------------------
// Step 3: Blind Re-implementation Verification (blackbox-reimpl)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Step 4: New-context self-test (blackbox-selftest)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Forge Orchestration (Parent Session Dashboard, Review, Child Sessions, Admit)
// ---------------------------------------------------------------------------

function loadVerifiedBatch(db: Store, parent: Session): VerifiedForgePuzzle[] {
  if (parent.meta.project !== 'blackbox-author')
    throw new Problem('仅 BlackBox 出题会话支持工坊操作')
  if (!parent.final) throw new Problem('请先冻结出题会话的提交', 409)
  const report = db.report(parent, parent.final.testId)
  const verifiedPath = join(db.dir(parent, report), 'forge-verified.json')
  if (!existsSync(verifiedPath)) throw new Problem('找不到已校验的候选题数据', 404)
  return loadJson<VerifiedForgePuzzle[]>(verifiedPath)
}

function forgeReviewPath(db: Store, parent: Session) {
  return join(db.root, parent.meta.id, 'forge-review.json')
}

function puzzleFingerprint(p: VerifiedForgePuzzle, review: ForgeReviewItem) {
  // Bind both the visible instructions and the frozen code / verification inputs.
  // The organizer can still calibrate the limit and difficulty after self-testing.
  return digest(JSON.stringify([p, review.title ?? p.title, review.rule ?? p.rule]))
}

function loadForgeState(
  db: Store,
  parent: Session,
  batch: VerifiedForgePuzzle[],
): ForgeReviewState {
  const path = forgeReviewPath(db, parent)
  const sha = parent.final!.sha256
  if (existsSync(path)) {
    const existing = loadJson<ForgeReviewState>(path)
    if (existing.submissionSha256 === sha) {
      for (const p of batch) {
        const review = existing.items[p.slug]
        if (
          review.decision === 'approved' &&
          review.approvedFingerprint !== puzzleFingerprint(p, review)
        ) {
          review.decision = 'pending'
          delete review.approvedFingerprint
        }
      }
      return existing
    }
  }
  // A read-only preview or download must not create or replace a review record.
  return {
    submissionSha256: sha,
    items: Object.fromEntries(
      batch.map((p) => [
        p.slug,
        {
          slug: p.slug,
          decision: 'pending',
        },
      ]),
    ),
    admitted: [],
  }
}

function latestChildResults<T extends { slug: string }>(
  db: Store,
  parent: Session,
  project: 'blackbox-reimpl' | 'blackbox-selftest',
  resultFile: string,
  matches: (item: T) => boolean,
) {
  const children = db.sessions.filter(
    (s) => s.meta.project === project && s.meta.targetSessionId === parent.meta.id,
  )
  const bySlug: Record<string, T & { sessionId: string; model?: string; frozen: boolean }> =
    Object.create(null)
  const ordered = [...children].reverse()
  // Pending reports are only a fallback. A later freeze wins for each puzzle,
  // even if that session was created earlier or the new attempt scored lower.
  if (project === 'blackbox-selftest')
    ordered.sort((a, b) => (a.final?.submittedAt ?? '').localeCompare(b.final?.submittedAt ?? ''))
  for (const child of ordered) {
    const report = child.final
      ? child.reports.find((r) => r.testId === child.final!.testId)
      : child.reports.find((r) => r.status === 'completed')
    if (!report) continue
    const file = join(db.dir(child, report), resultFile)
    if (!existsSync(file)) continue
    const list = loadJson<T[]>(file)
    for (const item of list) {
      if (!matches(item)) continue
      bySlug[item.slug] = {
        ...item,
        sessionId: child.meta.id,
        model: child.meta.model,
        frozen: !!child.final,
      }
    }
  }
  return { children, bySlug }
}

function verification(db: Store, parent: Session, state: ForgeReviewState) {
  const current = (item: { slug: string; fingerprint: string }) =>
    !!item.fingerprint && state.items[item.slug]?.approvedFingerprint === item.fingerprint
  const reimpl = latestChildResults<ReimplItemResult>(
    db,
    parent,
    'blackbox-reimpl',
    'reimpl-results.json',
    current,
  )
  const selftest = latestChildResults<SelftestItemResult>(
    db,
    parent,
    'blackbox-selftest',
    'selftest-results.json',
    (item) => {
      const previous = reimpl.bySlug[item.slug]
      return (
        current(item) &&
        previous?.frozen &&
        previous.exact &&
        previous.sessionId === item.reimplSessionId
      )
    },
  )
  // Earlier runs did not require any fresh inputs. Retain their scores for
  // history, but never recommend their automatic quota.
  for (const result of Object.values(selftest.bySlug)) {
    if (!result.stats) {
      delete result.suggestedLimit
      result.limitReason = '旧版自测未记录有效新输入，请重新自测后再校准额度'
    }
  }
  return { reimpl, selftest }
}

export function forgeDashboard(db: Store, parent: Session, origin: string) {
  const batch = loadVerifiedBatch(db, parent)
  const state = loadForgeState(db, parent, batch)
  const { reimpl, selftest } = verification(db, parent, state)
  const childSummary = (s: Session) => ({
    id: s.meta.id,
    name: s.meta.name,
    project: s.meta.project,
    model: s.meta.model,
    createdAt: s.meta.createdAt,
    frozen: !!s.final,
    closed: !!s.meta.closedAt,
    taskUrl: s.meta.closedAt ? null : origin + '/s/' + s.meta.token + '/task',
    summary: s.final?.summary ?? s.reports[0]?.summary,
  })
  return {
    sessionId: parent.meta.id,
    model: parent.meta.model,
    tool: parent.meta.tool,
    effort: parent.meta.effort,
    tagLabels: puzzleTagLabels,
    puzzles: batch.map((p) => {
      const review = state.items[p.slug] ?? { slug: p.slug, decision: 'pending' as const }
      const admitted = state.admitted.find((a) => a.slug === p.slug)
      return {
        slug: p.slug,
        title: review.title ?? p.title,
        originalTitle: p.title,
        kind: p.kind,
        level: review.level ?? p.level,
        limit: review.limit ?? p.limit,
        tags: normalizeForgeTags(review.tags ?? p.tags),
        description: p.description,
        rule: review.rule ?? p.rule,
        originalRule: p.rule,
        examples: p.examples,
        tests: p.testExamples,
        validate: p.validate,
        generate: p.generate,
        solve: p.solve,
        metrics: p.metrics,
        review,
        reimpl: reimpl.bySlug[p.slug] ?? null,
        selftest: selftest.bySlug[p.slug] ?? null,
        admitted: admitted ?? null,
      }
    }),
    reimplSessions: reimpl.children.map(childSummary),
    selftestSessions: selftest.children.map((child) => ({
      ...childSummary(child),
      submittedAt: child.final?.submittedAt,
      currentTitles: Object.values(selftest.bySlug)
        .filter((result) => result.frozen && result.sessionId === child.meta.id)
        .map((result) => result.title),
    })),
    admitted: state.admitted,
  }
}

export function saveForgeReview(
  db: Store,
  parent: Session,
  payload: {
    items: Array<{
      slug: string
      applyLimitFrom?: string
      decision?: 'pending' | 'approved' | 'rejected'
      note?: string
      title?: string
      rule?: string
      level?: number
      limit?: number
      tags?: string[]
    }>
  },
) {
  if (parent.publishing) throw new Problem('收录期间不能修改审核结果', 409)
  const batch = loadVerifiedBatch(db, parent)
  const state = loadForgeState(db, parent, batch)
  if (!Array.isArray(payload.items) || !payload.items.length)
    throw new Problem('请提供要更新的审题列表')
  for (const patch of payload.items) {
    const target = batch.find((p) => p.slug === patch.slug)
    if (!target) throw new Problem('未知候选题：' + patch.slug)
    if (state.admitted.some((a) => a.slug === patch.slug))
      throw new Problem('已收录的题目不能再编辑', 409)
    const cur = state.items[patch.slug] ?? { slug: patch.slug, decision: 'pending' as const }
    if (patch.decision !== undefined) {
      if (!['pending', 'approved', 'rejected'].includes(patch.decision))
        throw new Problem('无效的审核结论')
      cur.decision = patch.decision
    }
    if (patch.note !== undefined) cur.note = String(patch.note).trim().slice(0, 400) || undefined
    if (patch.title !== undefined) {
      const t = String(patch.title).trim()
      if (!t || t.length > 40) throw new Problem('标题长度须为 1～40 字符')
      cur.title = t === target.title ? undefined : t
    }
    if (patch.rule !== undefined) {
      const r = String(patch.rule).trim()
      if (r.length < 5 || r.length > 400) throw new Problem('文字描述长度须为 5～400 字符')
      cur.rule = r === target.rule ? undefined : r
    }
    if (patch.level !== undefined) {
      const lv = Number(patch.level)
      if (!Number.isInteger(lv) || lv < 1 || lv > 5) throw new Problem('难度须为 1～5 的整数')
      cur.level = lv
    }
    if (patch.limit !== undefined) {
      const lim = Number(patch.limit)
      if (!Number.isInteger(lim) || lim < 1 || lim > 60)
        throw new Problem('查询额度须为 1～60 的整数')
      cur.limit = lim
    }
    if (patch.applyLimitFrom !== undefined) {
      if (Object.keys(patch).some((key) => key !== 'slug' && key !== 'applyLimitFrom'))
        throw new Problem('请单独确认建议额度')
      const result = verification(db, parent, state).selftest.bySlug[patch.slug]
      if (
        !result?.frozen ||
        !result.solved ||
        result.sessionId !== patch.applyLimitFrom ||
        !result.suggestedLimit
      )
        throw new Problem('当前没有可采用的已冻结建议，或自测结果已更新，请刷新状态', 409)
      cur.limit = result.suggestedLimit
    }
    if (patch.tags !== undefined) {
      const tags = forgePuzzleSchema.shape.tags.safeParse(patch.tags)
      if (!tags.success) throw new Problem('附加标签最多 6 个，须为小写字母、数字和短横线')
      cur.tags = normalizeForgeTags(tags.data)
    }
    const fingerprint = puzzleFingerprint(target, cur)
    if (patch.decision === 'approved') {
      cur.approvedFingerprint = fingerprint
    } else if (cur.decision !== 'approved' || cur.approvedFingerprint !== fingerprint) {
      if (cur.decision === 'approved') cur.decision = 'pending'
      delete cur.approvedFingerprint
    }
    state.items[patch.slug] = cur
  }
  saveJson(forgeReviewPath(db, parent), state)
  return state
}

function candidates(batch: VerifiedForgePuzzle[], state: ForgeReviewState, slugs?: string[]) {
  const available = (slug: string) =>
    state.items[slug]?.decision === 'approved' && !state.admitted.some((a) => a.slug === slug)
  if (slugs === undefined) return batch.filter((p) => available(p.slug))
  if (!Array.isArray(slugs) || !slugs.length || new Set(slugs).size !== slugs.length)
    throw new Problem('请选择不重复的候选题')
  return slugs.map((slug) => {
    const puzzle = batch.find((p) => p.slug === slug)
    if (!puzzle) throw new Problem('未知候选题：' + slug)
    if (!available(slug)) throw new Problem('请只选择已通过初审且尚未收录的题目：' + slug, 409)
    return puzzle
  })
}

export function createForgeReimplSession(
  db: Store,
  parent: Session,
  opts: { name?: string; model?: string; tool?: string; effort?: string; slugs?: string[] },
) {
  if (parent.publishing) throw new Problem('收录期间不能创建复现会话', 409)
  const batch = loadVerifiedBatch(db, parent)
  const state = loadForgeState(db, parent, batch)
  const selected = candidates(batch, state, opts.slugs)
  if (!selected.length) throw new Problem('请先在人工初审中至少通过 1 道题的文字描述', 409)
  const specs: ReimplSpecItem[] = selected.map((p) => {
    const rev = state.items[p.slug]
    const verifyCases = comparisonCases(p)
    return {
      slug: p.slug,
      fingerprint: rev.approvedFingerprint!,
      title: rev?.title ?? p.title,
      kind: p.kind,
      description: p.description,
      rule: rev?.rule ?? p.rule,
      examples: p.examples,
      verifyCases,
    }
  })
  const model = opts.model?.trim() || parent.meta.model
  const name =
    opts.name?.trim() || `盲写复现 · ${parent.meta.name} (${specs.length}题)`.slice(0, 80)
  const child = db.create(name, 'blackbox-reimpl', '', {
    model,
    tool: opts.tool?.trim() || parent.meta.tool,
    effort: opts.effort?.trim() || parent.meta.effort,
    targetSessionId: parent.meta.id,
  })
  try {
    saveJson(join(db.root, child.meta.id, 'reimpl-spec.json'), specs)
    return child
  } catch (err) {
    db.sessions.splice(db.sessions.indexOf(child), 1)
    rmSync(join(db.root, child.meta.id), { recursive: true, force: true })
    throw err
  }
}

export function createForgeSelftestSession(
  db: Store,
  parent: Session,
  opts: { name?: string; model?: string; tool?: string; effort?: string; slugs?: string[] },
) {
  if (parent.publishing) throw new Problem('收录期间不能创建自测会话', 409)
  const batch = loadVerifiedBatch(db, parent)
  const state = loadForgeState(db, parent, batch)
  const { reimpl } = verification(db, parent, state)
  const approved = candidates(batch, state, opts.slugs)
  const verified = approved.filter(
    ({ slug }) => reimpl.bySlug[slug]?.frozen && reimpl.bySlug[slug].exact,
  )
  if (!verified.length || (opts.slugs && verified.length !== approved.length))
    throw new Problem('请先冻结当前版本完全一致的盲写复现结果', 409)
  const specs: SelftestSpecItem[] = verified.map((p) => {
    const rev = state.items[p.slug]
    return {
      slug: p.slug,
      fingerprint: rev.approvedFingerprint!,
      reimplSessionId: reimpl.bySlug[p.slug].sessionId,
      title: rev?.title ?? p.title,
      kind: p.kind,
      level: rev?.level ?? p.level,
      description: p.description,
      examples: p.examples,
      tests: p.testExamples,
      hidden: p.hidden,
      reserve: p.reserve,
      validate: p.validate,
      solve: p.solve,
    }
  })
  const model = opts.model?.trim() || parent.meta.model
  const name =
    opts.name?.trim() || `新上下文自测 · ${parent.meta.name} (${specs.length}题)`.slice(0, 80)
  const child = db.create(name, 'blackbox-selftest', '', {
    model,
    tool: opts.tool?.trim() || parent.meta.tool,
    effort: opts.effort?.trim() || parent.meta.effort,
    targetSessionId: parent.meta.id,
  })
  try {
    saveJson(join(db.root, child.meta.id, 'selftest-spec.json'), specs)
    return child
  } catch (err) {
    db.sessions.splice(db.sessions.indexOf(child), 1)
    rmSync(join(db.root, child.meta.id), { recursive: true, force: true })
    throw err
  }
}

interface SourceOptions {
  slugs: string[]
  model?: string
  tool?: string
  effort?: string
  date?: string
}

// Export, preview and admission use the same frozen data and filename allocation.
// Only admission writes files or imports the generated code, under the build lock.
function prepareSources(db: Store, parent: Session, opts: SourceOptions) {
  const batch = loadVerifiedBatch(db, parent)
  const state = loadForgeState(db, parent, batch)
  if (!Array.isArray(opts.slugs) || !opts.slugs.length) throw new Problem('请至少选择一道题')
  for (const field of [opts.model, opts.tool, opts.effort, opts.date])
    if (field !== undefined && typeof field !== 'string') throw new Problem('出题信息须为文本')
  const model = opts.model?.trim() || parent.meta.model
  if (!model || model.length > 120) throw new Problem('请填写 1～120 个字符的出题模型名称')
  const tool = opts.tool?.trim() || parent.meta.tool
  const effort = opts.effort?.trim() || parent.meta.effort
  if (tool && tool.length > 80) throw new Problem('出题工具名称不能超过 80 个字符')
  if (effort && effort.length > 40) throw new Problem('推理强度不能超过 40 个字符')
  const date = opts.date?.trim() || parent.final!.submittedAt.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Problem('日期格式须为 YYYY-MM-DD')
  const { reimpl, selftest } = verification(db, parent, state)
  const puzzlesDir = join(db.repo, 'content/benchmarks/blackbox/puzzles')
  const files = existsSync(puzzlesDir)
    ? readdirSync(puzzlesDir).filter((f) => /^\d{3,}-.*\.ts$/.test(f))
    : []
  let nextNum = files.reduce((max, f) => Math.max(max, parseInt(f, 10)), 0)
  const sources = candidates(batch, state, opts.slugs).map((p) => {
    const { slug } = p
    const rev = state.items[slug]
    const comparison = reimpl.bySlug[slug]
    if (!comparison?.frozen || !comparison.exact)
      throw new Problem(slug + ' 须先冻结当前版本完全一致的盲写复现结果', 409)
    if (files.some((f) => f.replace(/^\d+-/, '') === slug + '.ts'))
      throw new Problem('题目短名已存在：' + slug, 409)
    nextNum += 1
    if (!Number.isSafeInteger(nextNum)) throw new Problem('无法分配有效的题号', 409)
    const number = String(nextNum)
    const st = selftest.bySlug[slug]?.frozen ? selftest.bySlug[slug] : undefined
    const author: PuzzleAuthor = {
      model,
      date,
      tool,
      effort,
      selfTest: st && { solved: st.solved, queries: st.queries, passed: st.codePassed },
    }
    const source = renderPuzzleTs(p, {
      puzzlesImport: '../../../../packages/engine/blackbox/puzzles.ts',
      author,
      reimpl: comparison,
      title: rev.title,
      rule: rev.rule,
      level: rev.level,
      limit: rev.limit ?? p.limit,
      tags: rev.tags,
    })
    return {
      slug,
      id: number.padStart(2, '0'),
      file: number.padStart(3, '0') + '-' + slug + '.ts',
      title: rev.title ?? p.title,
      fingerprint: rev.approvedFingerprint!,
      reimplSessionId: comparison.sessionId,
      selftestSessionId: st?.sessionId,
      source,
      sourceSha256: digest(source),
    }
  })
  if (new Set(sources.map((s) => s.title)).size !== sources.length)
    throw new Problem('所选题目标题不能重复')
  return { state, sources, puzzlesDir }
}

export function exportForgePuzzles(db: Store, parent: Session, opts: SourceOptions) {
  if (parent.publishing) throw new Problem('正在收录该批黑盒题目，请稍后导出', 409)
  const { sources } = prepareSources(db, parent, opts)
  return zipSync(Object.fromEntries(sources.map(({ file, source }) => [file, Buffer.from(source)])))
}

function prepareAdmission(db: Store, parent: Session, opts: SourceOptions) {
  const { state, sources, puzzlesDir } = prepareSources(db, parent, opts)
  const ready = sources.map((item) => {
    if (!item.selftestSessionId)
      throw new Problem(item.slug + ' 须在盲写复现后完成并冻结新上下文自测', 409)
    return { ...item, selftestSessionId: item.selftestSessionId }
  })
  return { state, sources: ready, puzzlesDir }
}

export function previewForgePuzzles(db: Store, parent: Session, opts: SourceOptions) {
  return prepareAdmission(db, parent, opts).sources
}

export async function admitForgePuzzles(
  db: Store,
  parent: Session,
  opts: SourceOptions & { reviewedSources?: Record<string, string> },
) {
  try {
    return await withBuildLock(db.repo, async (rebuild) => {
      const { state, sources, puzzlesDir } = prepareAdmission(db, parent, opts)
      for (const item of sources) {
        if (opts.reviewedSources?.[item.slug] !== item.sourceSha256)
          throw new Problem(item.slug + ' 的源码尚未审核或已变更，请逐题重新核对完整源码', 409)
      }

      mkdirSync(puzzlesDir, { recursive: true })
      const admitted: ForgeAdmittedRecord[] = []
      let rebuilt = false
      try {
        for (const { source, ...record } of sources) {
          writeFileSync(join(puzzlesDir, record.file), source, { flag: 'wx' })
          admitted.push({ ...record, admittedAt: new Date().toISOString() })
        }
        const catalog = await loadBlackbox(puzzlesDir)
        const local = db.projects.some((p) => p.id === 'blackbox')
          ? await import('./blackbox.ts')
          : null
        const titles = catalog.puzzles.map((p) => p.title)
        if (admitted.some((a) => titles.filter((title) => title === a.title).length > 1))
          throw new Problem('收录标题与现有题库重复', 409)
        if (existsSync(join(db.repo, 'content/benchmarks/blackbox/benchmark.yaml'))) {
          await rebuild()
          rebuilt = true
        }
        state.admitted.push(...admitted)
        saveJson(forgeReviewPath(db, parent), state)
        if (local && db.projects.includes(local.blackbox)) local.updateBlackboxCatalog(catalog)
        return { admitted, totalAdmitted: state.admitted.length }
      } catch (err) {
        for (const item of admitted) rmSync(join(puzzlesDir, item.file), { force: true })
        if (rebuilt) await rebuild()
        throw err
      }
    })
  } catch (err) {
    if (err instanceof Problem) throw err
    throw new Problem('收录失败：' + ((err as Error).message || String(err)), 422)
  }
}

export function warnSameAuthorForScope(puzzles: Puzzle[], model?: string) {
  if (!model?.trim()) return []
  return puzzles.filter((p) => isSameAuthor(p.author?.model, model)).map((p) => p.id)
}
