import { execFile, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { Mode } from '../../../local/types.ts'
import { createInterface } from 'node:readline'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { compress } from '../../game.ts'
import {
  start,
  TURN,
  simulate,
  replay,
  sides,
  type Bot,
  type Match,
  type Snapshot,
} from '../battle.ts'
import type { Arena, Pair, Side } from '../maps.ts'
import { sdk, initMs, turnMs, opponentSource } from './sdk.ts'

const runner = fileURLToPath(new URL('worker.mjs', import.meta.url))
type Response = { ms: number; keys: number[]; error?: string }
function player(signal: AbortSignal, mode: Mode) {
  const container = mode === 'docker' ? 'llmbench-arena-' + randomUUID() : ''
  const flags = [
    '--permission',
    '--max-old-space-size=256',
    '--experimental-vm-modules',
    '--disable-warning=ExperimentalWarning',
  ]
  const child = container
    ? spawn(
        'docker',
        [
          'run',
          '--rm',
          '--interactive',
          '--pull=never',
          '--name=' + container,
          '--network=none',
          '--read-only',
          '--cap-drop=ALL',
          '--security-opt=no-new-privileges',
          '--user=65534:65534',
          '--cpus=1',
          '--memory=512m',
          '--memory-swap=512m',
          '--pids-limit=64',
          '--log-driver=none',
          'node:24-slim',
          'node',
          ...flags,
          '--input-type=module',
          '-e',
          readFileSync(runner, 'utf8'),
        ],
        { stdio: 'pipe' },
      )
    : spawn(process.execPath, [...flags, '--allow-fs-read=' + runner, runner], {
        cwd: tmpdir(),
        env: {},
        stdio: 'pipe',
      })
  const finished = new Promise<void>((resolve) => child.once('close', () => resolve()))
  function interrupt() {
    child.kill('SIGKILL')
  }
  signal.addEventListener('abort', interrupt, { once: true })
  let pending: ((value: Response | Error) => void) | undefined
  let closed = false
  child.stderr.resume()
  function fail() {
    closed = true
    pending?.(Error('策略进程已结束或超出资源限制'))
  }
  child.on('error', fail).on('exit', fail)
  child.stdin.on('error', fail)
  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    try {
      pending?.(JSON.parse(line))
    } catch {
      fail()
    }
  })
  // The inner clock covers execution. This second deadline also catches
  // stalled module evaluation, serialization and unresponsive children.
  function request(data: unknown, limit: number): Promise<Response> {
    return new Promise((resolve, reject) => {
      if (closed || signal.aborted) return reject(Error('策略进程已结束'))
      const timer = setTimeout(
        () => {
          pending?.(Error('策略进程超时'))
          child.kill('SIGKILL')
        },
        limit + (container && limit === initMs ? 15000 : 500),
      )
      pending = (value) => {
        pending = undefined
        clearTimeout(timer)
        if (value instanceof Error) return reject(value)
        if (value.error) return reject(Error(value.error))
        if (!Number.isFinite(value.ms) || value.ms > limit)
          return reject(Error('超过 ' + limit + ' ms 限制'))
        resolve(value)
      }
      child.stdin.write(JSON.stringify(data) + '\n')
    })
  }
  let maxMs = 0,
    totalMs = 0,
    turns = 0
  return {
    async close() {
      signal.removeEventListener('abort', interrupt)
      if (!container) {
        if (!closed) interrupt()
        return
      }
      child.stdin.end()
      const watchdog = setTimeout(interrupt, 1000)
      await finished
      clearTimeout(watchdog)
      if (child.exitCode !== 0)
        await new Promise<void>((resolve) =>
          execFile('docker', ['rm', '--force', container], { timeout: 10000 }, (err) => {
            if (err && !err.message.includes('No such container'))
              console.error('请检查未清理的对战容器', container)
            resolve()
          }),
        )
    },
    async init(source: string, map: Arena, side: Side, seed: number) {
      return (await request({ source, sdk, map, config: { side, seed, timeMs: initMs } }, initMs))
        .ms
    },
    async act(state: Snapshot, lastInputs: Pair<number[]>, side: Side) {
      if (state.revive[side]) return Array<number>(TURN).fill(0)
      const { keys, ms } = await request(
        { state: { ...state, lastInputs }, timeMs: turnMs },
        turnMs,
      )
      if (
        !Array.isArray(keys) ||
        keys.length !== TURN ||
        keys.some((k) => !Number.isInteger(k) || k < 0 || k > 15 || (k & 3) === 3)
      )
        throw Error('按键必须是 0～15 的整数且不能同时左右')
      maxMs = Math.max(maxMs, ms)
      totalMs += ms
      turns++
      return keys
    },
    stats() {
      return { turns, maxMs, avgMs: totalMs / Math.max(1, turns) }
    },
  }
}

export async function check(source: string, map: Arena, signal: AbortSignal, mode: Mode = 'local') {
  const p = player(signal, mode)
  try {
    const init = await p.init(source, map, 0, 0)
    const keys = await p.act(start(map), [[], []], 0)
    return { initMs: init, keys, ...p.stats() }
  } finally {
    await p.close()
  }
}

export async function play(
  source: string,
  map: Arena,
  opponent: Bot,
  side: Side,
  seed: number,
  signal: AbortSignal,
  mode: Mode = 'local',
) {
  const agents = [player(signal, mode), player(signal, mode)]
  const pair: Match['bots'] = side === 0 ? ['Challenger', opponent] : [opponent, 'Challenger']
  const keys: Pair<number[]> = [[], []]
  let state = start(map)
  let last: Pair<number[]> = [[], []]
  const both = <T>(run: (i: Side) => Promise<T>) =>
    Promise.all(
      sides.map(async (i) => {
        try {
          return await run(i)
        } catch (e) {
          throw Error(
            map.id +
              ' · ' +
              pair[i] +
              ' P' +
              (i + 1) +
              ' · 第 ' +
              state.frame +
              ' 帧 · ' +
              (e as Error).message,
          )
        }
      }),
    ) as Promise<Pair<T>>
  try {
    const times = await both((i) =>
      agents[i].init(i === side ? source : opponentSource(opponent), map, i, seed),
    )
    while (state.result === null) {
      last = await both((i) => agents[i].act(state, last, i))
      for (let k = 0; k < TURN && state.result === null; k++) {
        const action: Pair<number> = [last[0][k], last[1][k]]
        keys[0].push(action[0])
        keys[1].push(action[1])
        state = simulate(map, state, action)
      }
    }
    const match: Match = { map: map.id, bots: pair, inputs: [compress(keys[0]), compress(keys[1])] }
    const { end, events } = replay(map, match)
    if (end.frame !== state.frame || end.result !== state.result) throw Error('重演结果不一致')
    const result =
      end.result === 'draw'
        ? ('draw' as const)
        : end.result === side
          ? ('win' as const)
          : ('loss' as const)
    return {
      match,
      stats: {
        map: map.id,
        opponent,
        side,
        result,
        frames: end.frame,
        deaths: end.deaths,
        switches: events.filter((e) => e.kind === 'switch').length,
        initMs: times[side],
        ...agents[side].stats(),
      },
    }
  } finally {
    await Promise.all(agents.map((a) => a.close()))
  }
}
export type Stats = Awaited<ReturnType<typeof play>>['stats']
