import { ensure } from '@llmbench/common'
import { STRUDEL_TEST_CATALOG } from './catalog.ts'
import type { AcousticScore } from 'strudel-ear/score'

// The catalog order also defines the stable identity of a leaderboard.
export function strudelSuite(ids: readonly string[]) {
  ensure(ids.length, '听音复现至少需要一首正式曲目')
  const selected = new Set(ids)
  ensure(selected.size === ids.length, '听音复现曲目 ID 重复')
  const tracks = STRUDEL_TEST_CATALOG.filter((t) => selected.has(t.id))
  ensure(tracks.length === ids.length, '听音复现仅接受正式曲目，包含示范曲或未知曲目')
  const ordered = tracks.map((t) => t.id)
  const all = tracks.length === STRUDEL_TEST_CATALOG.length
  return {
    id: all ? 'all' : ordered.join('-'),
    ids: ordered,
    title: all
      ? `全套 · ${tracks.length} 首`
      : (tracks.length === 1 ? '单曲 · ' : '组合 · ') + tracks.map((t) => t.title).join(' + '),
  }
}

export function strudelSuiteId(ids: readonly string[]) {
  return strudelSuite(ids).id
}

interface TrackScore {
  effectiveChars: number
  rendersUsed: number
  score: AcousticScore
}

export function summarizeStrudelRun(
  tracks: readonly TrackScore[],
  totalTracks: number,
  protocol: string,
) {
  ensure(tracks.length > 0 && tracks.length <= totalTracks, '听音复现曲目数量无效')
  const avg = (pick: (t: TrackScore) => number) =>
    Number((tracks.reduce((sum, t) => sum + pick(t), 0) / tracks.length).toFixed(1))
  return {
    protocol,
    total: avg((t) => t.score.total),
    pitch: avg((t) => t.score.pitch),
    rhythm: avg((t) => t.score.rhythm),
    timbre: avg((t) => t.score.timbre),
    balance: avg((t) => t.score.balance),
    tracksScored: tracks.length,
    totalTracks,
    totalRenders: tracks.reduce((sum, t) => sum + t.rendersUsed, 0),
    avgChars: avg((t) => t.effectiveChars),
  }
}

export type StrudelRunSummary = ReturnType<typeof summarizeStrudelRun>
