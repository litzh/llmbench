import type { Value } from '@llmbench/blackbox/puzzles'
import type {
  VerifyRequest,
  VerifyWorkerResult,
  ReimplWorkerResult,
  QueryWorkerResult,
} from 'blackbox/forge/worker'
import type { Mode } from '@llmbench/engine/project'
import { runBlackboxWorker } from './blackbox-sandbox.ts'

export async function verifyPuzzleInSandbox(
  ctx: { signal: AbortSignal; mode: Mode },
  req: VerifyRequest,
) {
  return runBlackboxWorker<VerifyWorkerResult>('forge', ctx, { op: 'verify', ...req }, 22000)
}

export async function runReimplInSandbox(
  ctx: { signal: AbortSignal; mode: Mode },
  solution: string,
  inputs: Value[],
) {
  return runBlackboxWorker<ReimplWorkerResult>(
    'forge',
    ctx,
    { op: 'reimpl', solution, inputs },
    18000,
  )
}

export async function queryForgePuzzleInSandbox(
  ctx: { signal: AbortSignal; mode: Mode },
  req: { validate: string; solve: string; input: Value },
) {
  return runBlackboxWorker<QueryWorkerResult>('forge', ctx, { op: 'query', ...req }, 12000)
}
