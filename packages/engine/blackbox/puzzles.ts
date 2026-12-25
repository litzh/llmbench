import { question, type Puzzle } from '@llmbench/blackbox/puzzles'
import type { Bank } from '../types.ts'

// Published puzzle source hashes include the original import path.
export * from '@llmbench/blackbox/puzzles'

export function blackboxBank(puzzles: Puzzle[]): Bank {
  return {
    questions: puzzles.map((p) => ({
      id: p.id,
      title: p.title,
      type: p.kind,
      prompt: question(p),
      difficulty: String(p.level),
      ...(p.tags.length ? { tags: [...p.tags] } : {}),
      ...(p.author ? { author: p.author } : {}),
    })),
    keys: Object.fromEntries(
      puzzles.map((p) => [
        p.id,
        { answer: p.rule, limit: p.limit, tests: p.tests, hidden: p.hidden, reserve: p.reserve },
      ]),
    ),
  }
}
