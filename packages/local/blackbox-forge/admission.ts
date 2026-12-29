import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { blackboxFolder, loadBlackbox } from '@llmbench/publishing/blackbox'
import { withBuildLock } from '@llmbench/publishing/lock'
import { renderPuzzleTs } from '@llmbench/blackbox/forge'
import type { PuzzleAuthor } from '@llmbench/blackbox/puzzles'
import { Problem } from '@llmbench/engine/project'
import type { Session, Store } from '../store.ts'
import { digest, saveJson } from './io.ts'
import { candidates, forgeReviewPath, loadReview, type ForgeAdmittedRecord } from './review.ts'
import { verification } from './verification.ts'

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
  const { batch, state } = loadReview(db, parent)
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
  const { reimpl, selftest } = verification(db, parent, state.items)
  const puzzlesDir = blackboxFolder(db.repo)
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
        const index = db.projects.findIndex((p) => p.id === 'blackbox')
        const project =
          index < 0 ? undefined : (await import('../blackbox.ts')).createBlackboxProject(catalog)
        const titles = catalog.puzzles.map((p) => p.title)
        if (admitted.some((a) => titles.filter((title) => title === a.title).length > 1))
          throw new Problem('收录标题与现有题库重复', 409)
        if (existsSync(join(db.repo, 'content/benchmarks/blackbox/benchmark.yaml'))) {
          await rebuild()
          rebuilt = true
        }
        state.admitted.push(...admitted)
        saveJson(forgeReviewPath(db, parent), state)
        if (project) db.projects[index] = project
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
