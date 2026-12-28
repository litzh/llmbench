import { normalizeForgeTags } from '@llmbench/blackbox/forge'
import { puzzleTagLabels } from '@llmbench/blackbox/puzzles'
import type { Session, Store } from '../store.ts'
import { loadReview } from './review.ts'
import { verification } from './verification.ts'

export function forgeDashboard(db: Store, parent: Session, origin: string) {
  const { batch, state } = loadReview(db, parent)
  const { reimpl, selftest } = verification(db, parent, state.items)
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
