import type { PublicAttempt, PublicEvaluation } from '@llmbench/publishing/question-results'
import type { Benchmark, Category, Run } from './data'
import { isFormalProject } from './formal'

export type PublishedAttempt = PublicAttempt & {
  current: boolean
  modelId: string
  evaluation: PublicEvaluation
}
export interface QuestionScore {
  id: string
  title: string
  project: string
  model: string
  profile: string
  effort: string
  score: number
  count: number
  date: string
}

export function aggregateQuestion(rows: PublishedAttempt[]) {
  const profiles = new Map<string, { sum: number; count: number; latest: PublishedAttempt }>()
  for (const row of rows) {
    const grade = row.evaluation
    if (!row.current || grade.source !== 'verified' || grade.maxScore <= 0) continue
    const group = profiles.get(row.profileId) ?? { sum: 0, count: 0, latest: row }
    group.sum += grade.score / grade.maxScore
    group.count++
    if (row.startedAt > group.latest.startedAt) group.latest = row
    profiles.set(row.profileId, group)
  }
  return Array.from(profiles.values(), ({ sum, count, latest }) => ({
    id: latest.questionId,
    model: latest.modelId,
    profile: latest.profileId,
    date: new Date(latest.startedAt).toISOString().slice(0, 10),
    count,
    score: sum / count,
  }))
}

export interface Entry {
  project: string
  category: Category
  track: string
  participant: string
  name: string
  model: string
  date: string
  value: number
  secondary: number
  question?: QuestionScore
  run?: Run
}

function score(b: Benchmark, r: Run): [number, number] | undefined {
  if (r.protocol === 'external') {
    if (r.switchrun) return [r.switchrun.private.solved, r.switchrun.private.score]
    if (r.poker?.count) return [r.poker.wins / r.poker.count, r.poker.meanAnte ?? 0]
    if (r.strudelEar) return [r.strudelEar.total, 0]
    if (b.metrics && r.metrics) {
      const value = r.metrics[b.metrics.primary]
      if (Number.isFinite(value)) return [b.metrics.order === 'asc' ? -value : value, 0]
    }
  }
  if (r.maze) return [r.maze.average, r.maze.passRate]
  if (r.total && r.correct != null) return [r.correct / r.total, 0]
}

export function projectEntry(b: Benchmark, r: Run): Entry | undefined {
  if (!isFormalProject(b.id) || b.category !== 'formal') return
  if (r.example || r.reference || r.local || b.scoring === 'manual') return
  const result = score(b, r)
  if (!result) return
  const suite = b.suites.find((s) => s.id === r.suite)
  return {
    project: b.id,
    category: b.category,
    model: r.model,
    name: r.name,
    date: r.date,
    run: r,
    participant: JSON.stringify([r.model, r.effort || r.config?.effort || '']),
    track: JSON.stringify([
      b.id,
      r.suite,
      r.protocol,
      r.timeout_seconds,
      (r.ids ?? suite?.ids)?.toSorted(),
      r.protocol === 'external' ? r.switchrun?.mapSet : undefined,
    ]),
    value: result[0],
    secondary: result[1],
  }
}

export function questionEntry(q: QuestionScore, name: string): Entry {
  return {
    project: q.project,
    category: 'formal',
    model: q.model,
    name,
    participant: q.profile,
    track: 'question:' + q.id,
    value: q.score,
    secondary: 0,
    date: q.date,
    question: q,
  }
}

const compare = (a: Entry, b: Entry) => b.value - a.value || b.secondary - a.secondary
type Standing = { entry: Entry; rank: number; size: number; points?: number }
type Row = {
  entry: Entry
  rank: number
  score: number
  projects: number
  tracks: number
  wins: number
}
const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length

// Rank only within a comparable track. Each project has the same weight even
// when it publishes many more questions than the others.
export function rankEntries(entries: Entry[]) {
  const tracks = new Map<string, Map<string, Entry>>()
  for (const e of entries) {
    if (e.category !== 'formal' || !isFormalProject(e.project)) continue
    const group = tracks.get(e.track) ?? new Map<string, Entry>()
    const old = group.get(e.participant)
    if (!old || compare(e, old) < 0 || (compare(e, old) === 0 && e.date > old.date))
      group.set(e.participant, e)
    tracks.set(e.track, group)
  }
  const standings: Standing[] = []
  const participants = new Map<string, Standing[]>()
  for (const track of tracks.values()) {
    const sorted = [...track.values()].sort(compare)
    for (let i = 0; i < sorted.length;) {
      let end = i + 1
      while (end < sorted.length && compare(sorted[i], sorted[end]) === 0) end++
      const size = sorted.length
      const points = size === 1 ? undefined : (size - end + (end - i - 1) / 2) / (size - 1)
      for (const entry of sorted.slice(i, end)) {
        const cell = { entry, rank: i + 1, size, points }
        standings.push(cell)
        if (points === undefined) continue
        const cells = participants.get(entry.participant) ?? []
        cells.push(cell)
        participants.set(entry.participant, cells)
      }
      i = end
    }
  }
  const rows: Row[] = []
  for (const cells of participants.values()) {
    const projects = new Map<string, number[]>()
    for (const { entry, points } of cells) {
      const scores = projects.get(entry.project) ?? []
      scores.push(points!)
      projects.set(entry.project, scores)
    }
    const score = Math.round(average([...projects.values()].map(average)) * 1000) / 10
    rows.push({
      entry: cells[0].entry,
      rank: 0,
      score,
      projects: projects.size,
      tracks: cells.length,
      wins: cells.filter((s) => s.rank === 1).length,
    })
  }
  rows.sort(
    (a, b) => b.score - a.score || b.tracks - a.tracks || a.entry.name.localeCompare(b.entry.name),
  )
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i && rows[i].score === rows[i - 1].score ? rows[i - 1].rank : i + 1
  }
  return { standings, rows }
}
