import { spawn } from 'node:child_process'
import { once } from 'node:events'
import type { Move } from './types.ts'

export type Execution =
  | { status: 'ok'; elapsedMs: number; moves: Move[] }
  | { status: 'unsolved' | 'timeout' | 'error' | 'invalid'; elapsedMs: number; error?: string }

export const outputLimit = 64 * 1024
export const startupMs = 15_000
export const nodeArgs = [
  '--permission',
  '--allow-fs-read=.',
  '--max-old-space-size=768',
  'runner-worker.mjs',
]

// Only the wire format is checked here. A well-formed sequence can still lose.
export function validMoves(input: unknown): input is Move[] {
  if (!Array.isArray(input) || input.length > 3600) return false
  let remaining = 3600
  for (const move of input) {
    if (!Array.isArray(move) || move.length !== 2) return false
    const [frames, keys] = move
    if (!Number.isInteger(frames) || frames < 1 || frames > remaining) return false
    if (!Number.isInteger(keys) || keys < 0 || keys > 15 || (keys & 3) === 3) return false
    remaining -= frames
  }
  return true
}

type ExecutionOptions = {
  container?: string
  entryArgs?: string[]
  onDiagnostic?: (tail: string) => void
}

export async function execute(
  cwd: string,
  map: unknown,
  timeoutMs: number,
  { container, entryArgs = [], onDiagnostic }: ExecutionOptions = {},
): Promise<Execution> {
  const child = container
    ? spawn('docker', ['start', '--attach', '--interactive', container])
    : spawn(process.execPath, [...nodeArgs, ...entryArgs], { cwd, env: {} })
  let started: number | undefined
  let elapsed: number | undefined
  let bytes = 0
  let failure: { status: 'timeout' | 'error'; error: string } | undefined
  const chunks: Buffer[] = []
  const logs: Buffer[] = []
  const stop = (error: string, status: 'error' | 'timeout' = 'error') => {
    if (failure) return
    failure = { status, error }
    if (started !== undefined) elapsed ??= Math.ceil(performance.now() - started)
    child.kill('SIGKILL')
  }
  let timer = setTimeout(() => stop('运行环境启动超时'), startupMs)
  const overLimit = (chunk: Buffer) => {
    bytes += chunk.length
    if (bytes > outputLimit) stop('求解器输出超过 64 KiB')
    return !!failure
  }
  child.stdin.on('error', () => stop('无法发送地图'))
  child.stderr.on('data', (chunk: Buffer) => {
    if (!overLimit(chunk) && onDiagnostic) logs.push(chunk)
  })
  child.stdout.on('data', (chunk: Buffer) => {
    if (failure) return
    if (started === undefined) {
      if (chunk.toString() !== '!') return stop('运行环境启动信号无效')
      clearTimeout(timer)
      started = performance.now()
      timer = setTimeout(() => stop('求解超时', 'timeout'), timeoutMs)
      child.stdin.end(JSON.stringify({ map, budget: { timeMs: timeoutMs } }))
      return
    }
    if (overLimit(chunk)) return
    chunks.push(chunk)
    if (elapsed === undefined && chunk.includes(10)) {
      // Stop the clock on a newline, then require a clean exit with exactly one reply.
      elapsed = Math.ceil(performance.now() - started)
      clearTimeout(timer)
      timer = setTimeout(() => stop('求解器未正常退出'), 2000)
    }
  })
  const [code] = await once(child, 'close').finally(() => clearTimeout(timer))
  if (started === undefined)
    throw new Error(failure?.error ?? '求解器运行环境启动失败，请检查 Node.js 24 和沙箱配置')
  const elapsedMs = elapsed ?? Math.ceil(performance.now() - started)
  // Only the development client can opt in. Keep diagnostics out of Execution and reports.
  if (onDiagnostic && logs.length)
    onDiagnostic(Buffer.concat(logs).subarray(-2048).toString('utf8'))
  if (failure) return { ...failure, elapsedMs }
  if (elapsedMs > timeoutMs) return { status: 'timeout', elapsedMs, error: '求解超时' }
  if (code !== 0)
    return { status: 'error', elapsedMs, error: '求解器执行失败，请检查语法和 solve 导出' }
  const reply = Buffer.concat(chunks).toString('utf8')
  if (elapsed === undefined || reply.indexOf('\n') !== reply.length - 1) {
    return { status: 'invalid', elapsedMs, error: '求解器应返回一份完整解法' }
  }
  let moves: unknown
  try {
    moves = JSON.parse(reply)
  } catch {
    return { status: 'invalid', elapsedMs, error: '无法解析求解器返回的 JSON' }
  }
  if (!validMoves(moves))
    return { status: 'invalid', elapsedMs, error: '需要 [帧数, 按键] 数组，请检查总帧数和按键组合' }
  if (!moves.length) return { status: 'unsolved', elapsedMs }
  return { status: 'ok', elapsedMs, moves }
}
