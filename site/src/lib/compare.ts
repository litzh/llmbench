import type { Run, ScoredRun } from './data'

export interface Column {
  run: Run
  data: ScoredRun
}
export function bucket(columns: Column[], id: string) {
  const [a, c] = columns.map((x) => x.data.results[id].correct)
  return (a ? 0 : 2) + (c ? 0 : 1)
}
export function bucketNames(columns: Column[]) {
  const labels = columns.map(({ run }) => run.name.split(' ')[0])
  const unique = new Set(labels).size === 2
  return [
    '共同答对',
    ...columns.map(
      ({ run }, i) => '仅 ' + (unique ? labels[i] : run.name + ' (' + (i + 1) + ')') + ' 答对',
    ),
    '共同未答对',
  ]
}
