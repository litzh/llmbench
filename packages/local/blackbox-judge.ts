import { compareOutputs, type Result } from 'blackbox/sandbox/check'
import type { Check } from 'blackbox/protocol'
import type { Example } from 'blackbox/puzzles'
import type { Context } from '@llmbench/engine/project'
import { runBlackboxWorker } from './blackbox-sandbox.ts'

export async function gradeProgram(
  ctx: Context,
  solution: string,
  hidden: Example[],
): Promise<Check> {
  const result = await runBlackboxWorker<Result>(
    'grade',
    ctx,
    { solution, inputs: hidden.map((t) => t.input) },
    18000,
  )
  return compareOutputs(hidden, result)
}
