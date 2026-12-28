import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  forgePuzzleSchema,
  normalizeForgeTags,
  type VerifiedForgePuzzle,
} from '@llmbench/blackbox/forge'
import { Problem } from '@llmbench/engine/project'
import type { Session, Store } from '../store.ts'
import { digest, loadJson, saveJson } from './io.ts'
import { verification } from './verification.ts'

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

function loadVerifiedBatch(db: Store, parent: Session): VerifiedForgePuzzle[] {
  if (parent.meta.project !== 'blackbox-author')
    throw new Problem('仅 BlackBox 出题会话支持工坊操作')
  if (!parent.final) throw new Problem('请先冻结出题会话的提交', 409)
  const report = db.report(parent, parent.final.testId)
  const verifiedPath = join(db.dir(parent, report), 'forge-verified.json')
  if (!existsSync(verifiedPath)) throw new Problem('找不到已校验的候选题数据', 404)
  return loadJson<VerifiedForgePuzzle[]>(verifiedPath)
}

export function forgeReviewPath(db: Store, parent: Session) {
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

export function loadReview(db: Store, parent: Session) {
  const batch = loadVerifiedBatch(db, parent)
  return { batch, state: loadForgeState(db, parent, batch) }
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
  const { batch, state } = loadReview(db, parent)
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
      const result = verification(db, parent, state.items).selftest.bySlug[patch.slug]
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

export function candidates(
  batch: VerifiedForgePuzzle[],
  state: ForgeReviewState,
  slugs?: string[],
) {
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
