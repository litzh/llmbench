import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Session, Store } from '../store.ts'
import { loadJson } from './io.ts'
import type { ReimplItemResult } from './reimpl.ts'
import type { SelftestItemResult } from './selftest.ts'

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

export function verification(
  db: Store,
  parent: Session,
  items: Record<string, { approvedFingerprint?: string }>,
) {
  const current = (item: { slug: string; fingerprint: string }) =>
    !!item.fingerprint && items[item.slug]?.approvedFingerprint === item.fingerprint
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
