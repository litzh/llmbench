import { registerPuzzles, type Puzzle } from '@llmbench/blackbox/puzzles'

export const puzzles: Puzzle[] = registerPuzzles(
  import.meta.glob('../../../../../content/benchmarks/blackbox/puzzles/*.ts', {
    eager: true,
    import: 'default',
  }),
)
