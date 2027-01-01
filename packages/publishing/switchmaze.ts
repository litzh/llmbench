import { z } from 'zod'
import { ensure } from '@llmbench/common'
import type { Bank } from '@llmbench/engine/types'
import { prompt, RELEASES, verify } from '@llmbench/engine/switchmaze/game'
import { globalMazeId, mazeQuestionCount } from '@llmbench/engine/switchmaze/ids'
import { solve } from '@llmbench/engine/switchmaze/solver'
import { levels, gradeMaze, summarizeMaze } from '@llmbench/engine/switchmaze/score'

const instruction =
  '禁止调用任何工具，包括发消息、汇报进度或委托其他人，禁止写代码。仅在最终回答直接提交一行移动序列。\n'
const entry = z.strictObject({
  id: z.string().regex(/^maze-\d{2}$/),
  difficulty: z.enum(['入门', '进阶', '困难', '专家']),
  rows: z.array(z.string()),
})

export function mazeBank(raw: unknown): Bank {
  const maps = z.array(entry).length(mazeQuestionCount).parse(raw)
  const bank: Bank = { questions: [], keys: {} }
  const seen = new Set<string>()
  for (const { id, difficulty, rows } of maps) {
    globalMazeId(id)
    const layout = rows.join('\n')
    ensure(!bank.keys[id] && !seen.has(layout), '迷宫题号或地图重复 ' + id)
    seen.add(layout)
    const name = '迷宫 ' + id.slice(-2)
    const maze = { name, rows }
    const variant = [...layout].some((c) => RELEASES[c]) ? 'release' : 'normal'
    const solution = solve(maze)
    ensure(
      solution.status === 'solved' && verify(maze, solution.moves).ok,
      '地图无解或无法确认最短距离 ' + id,
    )
    bank.questions.push({
      id,
      type: 'text',
      title: name,
      variant,
      difficulty,
      ability: Object.keys(levels).find((k) => levels[k as keyof typeof levels] === difficulty),
      prompt: instruction + prompt(maze),
    })
    // A route is graded by replay. There can be multiple shortest solutions.
    bank.keys[id] = { answer: '', maze }
  }
  return bank
}

// The original blind sessions only recorded final text. Never invent API settings,
// latency or token counts for those answers. Native API runs use experiment.json.
export function mazeSession(raw: unknown, bank: Bank) {
  const { effort, answers } = z
    .strictObject({
      effort: z.string().trim().min(1).max(40),
      answers: z.record(z.string(), z.string().max(1000000)),
    })
    .parse(raw)
  ensure(Object.keys(answers).length === bank.questions.length, '独立会话需要交齐整套答卷')
  const results = Object.fromEntries(
    bank.questions.map(({ id }) => {
      ensure(Object.hasOwn(answers, id), '缺少迷宫答卷 ' + id)
      const response = answers[id]
      return [id, { ...gradeMaze(bank.keys[id].maze!, response), response }]
    }),
  )
  const maze = summarizeMaze(bank.questions, results)
  return {
    detail: { results, maze },
    summary: {
      effort,
      suite: 'all',
      protocol: 'strict' as const,
      maze,
      correct: maze.passed,
      total: maze.total,
      valid: Object.values(results).filter((r) => r.valid).length,
    },
  }
}
