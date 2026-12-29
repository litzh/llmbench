import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { blackboxFolder, loadBlackbox } from '@llmbench/publishing/blackbox'
import {
  parseForgeBatch,
  validateAgainstExisting,
  verifyForgePuzzle,
  forgeAuthorGuide,
  forgeExampleBatch,
  normalizeForgeTags,
  type VerifiedForgePuzzle,
} from '@llmbench/blackbox/forge'
import { isSameAuthor, type Puzzle } from '@llmbench/blackbox/puzzles'
import { Problem, type Job, type Project } from '@llmbench/engine/project'
import { verifyPuzzleInSandbox } from '../blackbox-forge-sandbox.ts'
import { reportForgeError, saveJson } from './io.ts'

async function parseBatch(data: Buffer, repo?: string) {
  let raw: unknown
  try {
    raw = JSON.parse(data.toString())
  } catch {
    throw new Problem('提交内容应为合法的 JSON 数组（1～12 道题）', 422)
  }
  const existing = await currentCatalog(repo)
  try {
    const batch = parseForgeBatch(raw)
    validateAgainstExisting(batch, existing)
    return { batch, existing }
  } catch (e) {
    reportForgeError(e)
  }
}

async function currentCatalog(repo?: string) {
  const folder = blackboxFolder(repo)
  if (
    !existsSync(folder) ||
    !readdirSync(folder).some((name) => !name.startsWith('.') && name.endsWith('.ts'))
  )
    return []
  return (await loadBlackbox(folder)).puzzles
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
  async route(ctx, method, path) {
    if (method !== 'GET') return
    if (path === '/guide') return { body: forgeAuthorGuide(), type: 'text/markdown; charset=utf-8' }
    if (path === '/example') return { body: forgeExampleBatch() }
    if (path === '/catalog') {
      const existing = await currentCatalog(ctx.repo)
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
  async check(ctx, data) {
    const { batch } = await parseBatch(data, ctx.repo)
    return {
      ok: true,
      count: batch.length,
      slugs: batch.map((p) => p.slug),
      notice: '静态格式检查通过。请调用 POST /test 在 QuickJS 沙箱中验证代码、用例和去重。',
    }
  },
  async test(ctx: Job, data) {
    const { batch, existing } = await parseBatch(data, ctx.repo)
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

export function warnSameAuthorForScope(puzzles: Puzzle[], model?: string) {
  if (!model?.trim()) return []
  return puzzles.filter((p) => isSameAuthor(p.author?.model, model)).map((p) => p.id)
}
