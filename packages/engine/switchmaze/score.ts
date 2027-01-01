import { step, type Maze } from './game.ts'
import { grade } from './grade.ts'
import { ensure, type Grade, type Question } from '../types.ts'

export interface MazeResult {
  score: number
  steps: number
  message: string
  errorStep?: number
  deadStep?: number
  hidden: boolean
  after: number
}

export function gradeMaze(maze: Maze, response: string): Grade {
  const result = grade(maze, response)
  const { score, states, message, errorStep, deadStep } = result
  ensure(score != null, '无法确认迷宫最短距离')
  const steps = states.length - 1
  const lost = deadStep == null ? null : states[deadStep]
  const hidden = !!lost && (['U', 'D', 'L', 'R'] as const).some((d) => step(maze, lost, d) !== lost)
  const sequence = response
    .trim()
    .replace(/^```(?:text|txt|plaintext)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i, '$1')
    .replace(/\s/g, '')
  const valid = response.length <= 65536 && /^[udlr]+$/i.test(sequence)
  return {
    correct: result.ok,
    valid,
    status: result.ok
      ? 'correct'
      : !response.trim()
        ? 'empty_response'
        : valid
          ? 'incorrect'
          : 'syntax_error',
    maze: {
      score,
      steps,
      message,
      errorStep,
      deadStep,
      hidden,
      after: deadStep == null ? 0 : steps - deadStep,
    },
  }
}

export const levels = { easy: '入门', medium: '进阶', hard: '困难', expert: '专家' } as const

export function mazeStats(rows: { correct: boolean; maze?: MazeResult }[]) {
  const total = rows.length
  const passed = rows.filter((r) => r.correct).length
  const sum = rows.reduce((s, r) => s + Math.round((r.maze?.score ?? 0) * 100), 0)
  return {
    total,
    passed,
    passRate: total ? passed / total : 0,
    average: total ? Math.round(sum / total) / 100 : 0,
    optimal: rows.filter((r) => r.maze?.score === 100).length,
    dead: rows.filter((r) => r.maze?.deadStep != null).length,
    hidden: rows.filter((r) => r.maze?.hidden).length,
    continued: rows.filter((r) => r.maze && r.maze.after > 0).length,
  }
}

export function summarizeMaze(questions: Question[], results: Record<string, Grade>) {
  const done = questions.filter((q) => results[q.id])
  const stats = (group: Question[]) => mazeStats(group.map((q) => results[q.id]))
  return {
    ...stats(done),
    byDifficulty: Object.fromEntries(
      Object.entries(levels).map(([key, level]) => [
        key,
        stats(done.filter((q) => q.difficulty === level)),
      ]),
    ),
    byMechanic: Object.fromEntries(
      ['normal', 'release'].map((key) => [key, stats(done.filter((q) => q.variant === key))]),
    ),
  }
}
export type MazeSummary = ReturnType<typeof summarizeMaze>
