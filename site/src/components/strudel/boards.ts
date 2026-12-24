import type { StrudelRunDetail, StrudelRunSummary } from '../../../../packages/cli/strudel-ear.ts'
import { strudelSuite, summarizeStrudelRun } from '../../../../packages/engine/strudel/results.ts'
import { ensure } from '../../../../packages/engine/types.ts'
import type { Benchmark, ExternalRun } from '../../lib/data'

type RankedRun = ExternalRun & { strudelEar: StrudelRunSummary }

export function strudelBoards(b: Benchmark) {
  const runs = b.runs.filter(
    (r): r is RankedRun =>
      r.protocol === 'external' && !!r.strudelEar && !r.example && !r.reference,
  )
  return b.suites.flatMap(({ id, ids }) => {
    const suite = strudelSuite(ids)
    ensure(id === suite.id, '榜单与考核曲目不一致')
    const rows = runs.filter((r) => r.suite === id)
    for (const { strudelEar: result } of rows) {
      ensure(
        result.protocol === b.strudelEar?.protocol &&
          result.tracksScored === ids.length &&
          result.totalTracks === b.count,
        '成绩与榜单范围不一致',
      )
    }
    rows.sort((a, b) => b.strudelEar.total - a.strudelEar.total || a.id.localeCompare(b.id))
    return rows.length ? [{ ...suite, rows }] : []
  })
}

export function checkedRunDetail(run: RankedRun, { tracks }: StrudelRunDetail) {
  const suite = strudelSuite(tracks.map((t) => t.id))
  ensure(suite.id === run.suite, '逐曲成绩与所选榜单不一致')
  const ordered = suite.ids.map((id) => tracks.find((track) => track.id === id)!)
  const { protocol, totalTracks } = run.strudelEar
  const summary = summarizeStrudelRun(ordered, totalTracks, protocol)
  for (const key of Object.keys(summary) as (keyof StrudelRunSummary)[])
    ensure(summary[key] === run.strudelEar[key], '逐曲成绩与榜单汇总不一致')
  return { summary, tracks: ordered }
}
