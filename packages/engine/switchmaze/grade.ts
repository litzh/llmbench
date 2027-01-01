import { verify, type Maze, type Verdict } from './game.ts'
import { firstDeadStep, solve } from './solver.ts'

/** 未确认最短距离时，只确认通关，不能拿参考路线代替最短解算分。 */
export type Score = { score: number | null; optimal?: number }
export type Review = Verdict & Score & { deadStep?: number }

export function scoreWin(maze: Maze, steps: number, maxStates?: number): Score {
  const result = solve(maze, { maxStates })
  if (result.status !== 'solved') return { score: null }
  const optimal = result.moves.length
  if (!Number.isSafeInteger(steps) || steps < optimal) throw new Error('通关步数无效')
  if (steps === optimal) return { optimal, score: 100 }
  return { optimal, score: Math.min(99.99, Math.round(7000 + (3000 * optimal) / steps) / 100) }
}

// 出题、单题验证和评分统一不限步。旧地图里的 limit 仅供手动挑战使用。
export function grade(maze: Maze, answer: string, maxStates?: number): Review {
  const free = { name: maze.name, rows: maze.rows }
  const result = verify(free, answer)
  if (result.ok) return { ...result, ...scoreWin(free, result.states.length - 1, maxStates) }
  return {
    ...result,
    score: 0,
    deadStep: result.states.length ? firstDeadStep(free, result.states, maxStates) : undefined,
  }
}
