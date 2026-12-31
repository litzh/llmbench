import { puzzleScopes as standardScopes, type Puzzle } from 'blackbox/puzzles'
export * from 'blackbox/puzzles'

// Batch membership is separate from puzzle tags, which are part of the historical question hashes.
export const boxCollections = [
  { id: 'classic', title: '原版', first: 1, last: 24 },
  { id: 'pilot', title: '首批原创', first: 25, last: 30 },
  { id: 'advanced', title: '进阶原创', first: 31, last: 36 },
  { id: 'challenge', title: '追加挑战', first: 37, last: 42 },
]

export function boxCollection(id: string) {
  const number = Number(id)
  return boxCollections.find(({ first, last }) => number >= first && number <= last)
}

export function puzzleScopes(puzzles: Puzzle[]) {
  const [all, ...rest] = standardScopes(puzzles)
  const batches = boxCollections.flatMap((batch) => {
    const group = puzzles.filter((p) => boxCollection(p.id) === batch)
    return group.length
      ? [
          {
            id: 'batch:' + batch.id,
            title: batch.title + ' · ' + group.length + ' 题',
            puzzles: group,
          },
        ]
      : []
  })
  return [all, ...batches, ...rest]
}
