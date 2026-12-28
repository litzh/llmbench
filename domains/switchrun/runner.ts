import { spawn } from 'node:child_process'
import { disposableContainer, withContainer } from '@llmbench/sandbox/node'
import type { Level } from 'switch/run/game'
import {
  outputLimit,
  startupMs,
  runSolver as solve,
  type SolverExecutor,
  type SolverResult,
  type SolverOptions,
  type DuelExecutor,
} from 'switch/run/runner'

const limits = { timeout: startupMs, maxBuffer: outputLimit }

const dockerSolver: SolverExecutor = ({ cwd, args, signal }, run) =>
  withContainer<SolverResult>(
    {
      memory: '1g',
      workdir: '/work',
      mounts: [[cwd, '/work']],
      entrypoint: '/usr/bin/env',
      args: ['-i', '/usr/local/bin/node', ...args],
    },
    { ...limits, signal, describe: (result) => '清理前对局状态为 ' + result.status },
    (command) => run(spawn('docker', command)),
  )

const dockerDuel: DuelExecutor = ({ flags, worker }) => {
  const container = disposableContainer(
    'arena',
    {
      memory: '512m',
      ipc: 'private',
      args: ['node', ...flags, '--input-type=module', '-e', worker],
    },
    limits,
  )
  const child = spawn('docker', container.args)
  return {
    child,
    startupMs,
    async cleanup() {
      if (child.exitCode === 0) return
      try {
        await container.cleanup()
      } catch (err) {
        throw new Error('对战容器清理失败，请检查 ' + container.name, { cause: err })
      }
    },
  }
}

type Mode = 'local' | 'docker'
function select<T>(mode: Mode, isolated: T) {
  if (mode === 'docker') return isolated
  if (mode === 'local') return undefined
  throw new Error('需要明确选择 docker 或 local 沙箱')
}
export const solverExecutor = (mode: Mode) => select(mode, dockerSolver)
export const duelExecutor = (mode: Mode) => select(mode, dockerDuel)

// A missing or invalid LLMBench mode must never select Switch's trusted default.
export async function runSolver(
  source: string,
  map: Level,
  { sandbox, ...options }: Omit<SolverOptions, 'executor'> & { sandbox: Mode },
) {
  return solve(source, map, { ...options, executor: solverExecutor(sandbox) })
}
