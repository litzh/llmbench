import { existsSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { POKER_ENGINE } from '../../packages/engine/poker.ts'
import { Failure, start } from './kit/process.mjs'

export const limits = { first: 5000, step: 1000, game: 60000 }

export function engineRoot(value) {
  const engine = resolve(value || process.env.ENGINE_ROOT || join(import.meta.dirname, 'engine'))
  const manifest = join(engine, 'package.json')
  if (
    !existsSync(manifest) ||
    !existsSync(join(engine, 'src/server/index.ts')) ||
    JSON.parse(readFileSync(manifest, 'utf8')).version !== POKER_ENGINE
  )
    throw Error(
      `需要引擎 ${POKER_ENGINE} 及 src/server/index.ts。请检查 ${engine}，或取消 ENGINE_ROOT 使用内置引擎`,
    )
  return engine
}

const config = {
  deck: 'b_red',
  stake: 'stake_white',
  challenge: null,
  observation: 'player',
  unlocks: 'all',
  allowCheats: false,
  allowSimulation: false,
  persist: false,
  endless: false,
  maxSteps: 10000,
}
const record = (value) => value && typeof value === 'object' && !Array.isArray(value)
const check = (ok, status, msg) => {
  if (!ok) throw new Failure(status, msg)
}

export function engineAt(root) {
  const server = start([process.execPath, 'src/server/index.ts'], root, true)
  let serial = 0
  async function request(method, params = {}, deadline = Infinity) {
    const id = ++serial
    const limit = performance.now() + 10000
    const reply = await server.exchange(
      { id, method, params },
      Math.min(deadline, limit),
      deadline <= limit ? 'timeout' : 'engine_error',
    )
    check(reply?.id === id && typeof reply.ok === 'boolean', 'engine_error', '引擎响应 id 或格式错误')
    if (!reply.ok) {
      const code = reply.error?.code
      const system =
        !code || ['INTERNAL_ERROR', 'SAVE_FAILED', 'TERMINAL', 'NOT_INITIALIZED'].includes(code)
      const status = system
        ? 'engine_error'
        : method === 'step'
          ? 'invalid_action'
          : method === 'preview'
            ? 'protocol_error'
            : 'engine_error'
      throw new Failure(status, method + ' 被拒绝 ' + (code ?? ''))
    }
    check(record(reply.result), 'engine_error', '引擎缺少 result')
    return reply.result
  }
  async function actions(deadline) {
    const all = []
    let offset = 0
    for (;;) {
      const page = await request('legal_actions', { offset }, deadline)
      check(Array.isArray(page.actions), 'engine_error', '缺少动作列表')
      all.push(...page.actions)
      if (!page.hasMore) return all
      check(
        Number.isSafeInteger(page.nextOffset) && page.nextOffset > offset,
        'engine_error',
        '无效分页',
      )
      offset = page.nextOffset
    }
  }
  return { request, actions, stop: server.stop }
}

async function decide(policy, engine, observation, actions, id, deadline) {
  // The service already projects player information. Drop any debug fields
  // defensively. No private reset parameters, events or statistics cross over.
  const { seed, drawPile, fullDeck, debug, ...visible } = observation
  check(visible.observation === 'player', 'engine_error', '非玩家视角')
  let message = { type: 'decide', id, observation: visible, actions }
  for (let previews = 0; ; previews++) {
    const reply = await policy.exchange(message, deadline)
    check(
      record(reply) && reply.id === id && Object.keys(reply).length === 2,
      'protocol_error',
      '回复必须包含对应 id 和 action 或 preview',
    )
    if (record(reply.action) && typeof reply.action.type === 'string') return reply.action
    const hands = reply.preview
    check(
      visible.phase === 'PLAYING_BLIND' &&
        previews < 4 &&
        Array.isArray(hands) &&
        hands.length > 0 &&
        hands.length <= 1000 &&
        hands.every(
          (h) =>
            Array.isArray(h) &&
            h.length >= 1 &&
            h.length <= 5 &&
            h.every((i) => Number.isSafeInteger(i) && i >= 0) &&
            new Set(h).size === h.length,
        ),
      'protocol_error',
      '无效的预览请求、阶段或批数',
    )
    const data = await engine.request('preview', { hands }, deadline)
    check(
      Array.isArray(data.previews) && data.previews.length === hands.length,
      'engine_error',
      '引擎预览数量不匹配',
    )
    message = { type: 'preview', id, previews: data.previews }
  }
}

export async function game(engine, seed, launch, budget = limits) {
  const feedback = { finalScore: 0, targetScore: 0 }
  function updateRound(obs) {
    const blind = obs.activeBlind
    if (!blind) return
    feedback.targetScore = blind.targetScore
    feedback.finalScore = obs.roundScore
    feedback.bossId = blind.slot === 2 ? blind.id : undefined
  }
  const row = {
    seed,
    status: 'engine_error',
    peakAnte: 1,
    round: 0,
    steps: 0,
    bestHandScore: 0,
    bossesDefeated: 0,
    invalidActions: 0,
  }
  let policy,
    obs,
    sent,
    decisionMs = 0
  try {
    obs = await engine.request('reset', { ...config, seed })
    updateRound(obs)
    const end = performance.now() + budget.game
    while (!obs.terminal) {
      check(performance.now() < end, 'timeout', '整局超时')
      const actions = await engine.actions(end)
      check(actions.length > 0, 'engine_error', '非终局没有可用动作')
      const begin = performance.now()
      const deadline = Math.min(end, begin + (policy ? budget.step : budget.first))
      policy ??= launch()
      sent = undefined
      try {
        sent = await decide(policy, engine, obs, actions, row.steps + 1, deadline)
      } finally {
        decisionMs += performance.now() - begin
      }
      const next = await engine.request('step', { action: sent }, end)
      const s = next.stats
      check(
        record(next.observation) &&
          s?.steps === row.steps + 1 &&
          Number.isInteger(s.ante) &&
          [s.round, s.bestHandScore, s.bossesDefeated, s.invalidActions].every(
            (x) => Number.isFinite(x) && x >= 0,
          ),
        'engine_error',
        '引擎统计异常',
      )
      obs = next.observation
      // The active blind disappears as soon as its cash-out becomes available.
      updateRound(obs)
      const wonRound = next.events?.find((event) => event.type === 'ROUND_WON')
      if (wonRound) {
        feedback.finalScore = wonRound.roundScore
        policy.roundWon?.(wonRound.roundScore)
      }
      row.peakAnte = Math.max(row.peakAnte, Math.min(8, s.ante))
      for (const k of ['round', 'steps', 'bestHandScore', 'bossesDefeated', 'invalidActions'])
        row[k] = s[k]
      check(performance.now() <= end, 'timeout', '整局超时')
      if (s.terminationReason === 'MAX_STEPS' || (!obs.terminal && row.steps >= config.maxSteps)) {
        row.status = 'step_limit'
        return { row, feedback, decisionMs }
      }
    }
    await policy?.finish()
    row.status = obs.terminationReason === 'MAX_STEPS' ? 'step_limit' : obs.won ? 'win' : 'loss'
    return { row, feedback, decisionMs }
  } catch (error) {
    row.status = error instanceof Failure ? error.status : 'client_error'
    if (row.status === 'invalid_action') row.invalidActions++
    const diagnostic = {
      seed,
      step: row.steps + 1,
      phase: obs?.phase,
      action: sent?.type,
      error: error.message,
      stderr: policy?.stderr?.(),
    }
    return { row, feedback, decisionMs, diagnostic }
  } finally {
    policy?.stop()
  }
}
