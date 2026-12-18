// Minimal JSON Lines peer for the evaluator tests. Each round lasts exactly two decisions.
import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'

let seed, rounds, steps
const pick = { type: 'SELECT_BLIND' }
const play = {
  type: 'PLAY_HAND',
  minCards: 1,
  maxCards: 2,
  availableIndices: [0, 1],
  requiredIndices: [],
  orderMatters: true,
}

function state() {
  const playing = steps % 2 === 1
  const terminal = steps === rounds * 2
  const won = terminal && rounds === 8
  const finished = Math.floor(steps / 2)
  // The short loss drops an ante at the end; the win advances past the 8th.
  const ante = terminal && !won ? 1 : finished + 1
  const round = Math.ceil(steps / 2)
  const phase = terminal
    ? won
      ? 'WIN_PROMPT'
      : 'GAME_OVER'
    : playing
      ? 'PLAYING_BLIND'
      : 'BLIND_SELECT'
  const terminationReason = terminal ? (won ? 'WON' : 'BLIND_FAILED') : null
  const progress = { terminal, won, steps, ante, round, terminationReason }
  return {
    observation: {
      ...progress,
      phase,
      observation: seed === 'DEMO29A' ? 'omniscient' : 'player',
      money: rounds === 1 ? 4 : 7,
      seed,
      debug: {},
      drawPile: [],
      fullDeck: [],
      hand: playing ? [{ rank: 'K', suit: 'Hearts' }, { faceDown: true }] : [],
    },
    stats: {
      ...progress,
      seed: terminal ? seed : null,
      bestHandScore: finished * 20,
      bossesDefeated: finished - Number(terminal && !won),
      invalidActions: 0,
    },
    events: [{ type: 'INFO', message: 'not-part-of-decide' }],
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params = {} } = JSON.parse(line)
  const ok = (result) => console.log(JSON.stringify({ id, ok: true, result }))
  const fail = (code) =>
    console.log(JSON.stringify({ id, ok: false, error: { code, message: 'fixture failure' } }))
  if (method === 'reset') {
    assert.notEqual(seed, 'DEMO29A', '运行器应在引擎异常后重新创建进程')
    seed = params.seed
    steps = 0
    rounds = seed.endsWith('7') ? 8 : seed.endsWith('8') ? 2 : 1
    for (const [key, value] of Object.entries({
      deck: 'b_red',
      stake: 'stake_white',
      observation: 'player',
      unlocks: 'all',
      persist: false,
      allowCheats: false,
      allowSimulation: false,
      endless: false,
      maxSteps: 10000,
    }))
      assert.equal(params[key], value, key)
    ok(state().observation)
  } else if (method === 'legal_actions') {
    assert.ok(!params.expand)
    assert.equal(state().observation.terminal, false)
    if (steps % 2 === 0) ok({ actions: [pick], hasMore: false, nextOffset: null })
    else if (!params.offset) ok({ actions: [play], hasMore: true, nextOffset: 1 })
    else {
      assert.equal(params.offset, 1)
      ok({ actions: [{ type: 'SORT_HAND', mode: 'rank' }], hasMore: false, nextOffset: null })
    }
  } else if (method === 'preview') {
    assert.equal(steps % 2, 1)
    if (params.hands[0][0] === 9) {
      fail('INVALID_CARD_INDEX')
      continue
    }
    if (params.hands.length === 1) {
      await wait(800)
      ok({ previews: [{ hidden: false, baseChips: 20, scoringIndices: [0] }] })
      continue
    }
    assert.deepEqual(params.hands, [[1], [0]])
    ok({ previews: [{ hidden: true }, { hidden: false, baseChips: 20, scoringIndices: [0] }] })
  } else if (method === 'step') {
    const action = params.action
    if (action.type === 'SORT_HAND') fail('INTERNAL_ERROR')
    else if (action.indices?.[0] === 9) fail('INVALID_ACTION')
    else {
      assert.deepEqual(action, steps % 2 ? { type: 'PLAY_HAND', indices: [0] } : pick)
      // Allow later seeds to finish first when the evaluator has several workers.
      if (steps === 1 && rounds === 1) await wait(80)
      steps++
      const next = state()
      if (seed === 'DEMO299' && next.stats.terminal) {
        next.stats.terminationReason = next.observation.terminationReason = 'MAX_STEPS'
      }
      ok(next)
    }
  } else assert.fail('Unexpected method ' + method)
}
