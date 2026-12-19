import { registerPuzzles, type Puzzle } from '../../../../packages/engine/blackbox/puzzles.ts'

export const puzzles: Puzzle[] = registerPuzzles(
  import.meta.glob('../../../../content/benchmarks/blackbox/puzzles/*.ts', {
    eager: true,
    import: 'default',
  }),
)
