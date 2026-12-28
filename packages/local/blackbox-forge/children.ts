import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { comparisonCases } from '@llmbench/blackbox/forge'
import { Problem } from '@llmbench/engine/project'
import type { Session, Store } from '../store.ts'
import { saveJson } from './io.ts'
import type { ReimplSpecItem } from './reimpl.ts'
import type { SelftestSpecItem } from './selftest.ts'
import { candidates, loadReview } from './review.ts'
import { verification } from './verification.ts'

type ChildOptions = {
  name?: string
  model?: string
  tool?: string
  effort?: string
  slugs?: string[]
}
type ChildSpec =
  { stage: 'reimpl'; specs: ReimplSpecItem[] } | { stage: 'selftest'; specs: SelftestSpecItem[] }

function createChild(db: Store, parent: Session, opts: ChildOptions, { stage, specs }: ChildSpec) {
  const label = stage === 'reimpl' ? '盲写复现' : '新上下文自测'
  const name =
    opts.name?.trim() ||
    (label + ' · ' + parent.meta.name + ' (' + specs.length + '题)').slice(0, 80)
  const child = db.create(name, 'blackbox-' + stage, '', {
    model: opts.model?.trim() || parent.meta.model,
    tool: opts.tool?.trim() || parent.meta.tool,
    effort: opts.effort?.trim() || parent.meta.effort,
    targetSessionId: parent.meta.id,
  })
  try {
    saveJson(join(db.root, child.meta.id, stage + '-spec.json'), specs)
    return child
  } catch (err) {
    db.sessions.splice(db.sessions.indexOf(child), 1)
    rmSync(join(db.root, child.meta.id), { recursive: true, force: true })
    throw err
  }
}

export function createForgeReimplSession(db: Store, parent: Session, opts: ChildOptions) {
  if (parent.publishing) throw new Problem('收录期间不能创建复现会话', 409)
  const { batch, state } = loadReview(db, parent)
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
  return createChild(db, parent, opts, { stage: 'reimpl', specs })
}

export function createForgeSelftestSession(db: Store, parent: Session, opts: ChildOptions) {
  if (parent.publishing) throw new Problem('收录期间不能创建自测会话', 409)
  const { batch, state } = loadReview(db, parent)
  const { reimpl } = verification(db, parent, state.items)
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
  return createChild(db, parent, opts, { stage: 'selftest', specs })
}
