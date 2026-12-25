import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { sha } from '../packages/engine/types.ts'

test('v0.5 · Poker 通过 JSON Lines 重放固定动作，保持玩家观察、合法动作、计分和结局', async (t) => {
  const { poker } = JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures/v0.5/domains.json'), 'utf8'),
  )
  const { engineAt, engineRoot } = await import(
    new URL('../tools/poker-rogue/session.mjs', import.meta.url).href
  )
  const engine = engineAt(engineRoot(join(import.meta.dirname, '../tools/poker-rogue/engine')))
  t.after(() => engine.stop())

  const observations = [await engine.request('reset', { seed: poker.seed })]
  const legalActions = []
  const handScores = []
  for (const action of poker.actions) {
    legalActions.push(await engine.actions())
    const { observation, events } = await engine.request('step', { action })
    observations.push(observation)
    for (const event of events) {
      if (event.type === 'HAND_SCORED') handScores.push(event.handScore)
    }
  }
  assert.deepEqual(handScores, poker.handScores)
  assert.deepEqual(await engine.request('stats'), poker.stats)
  assert.deepEqual((await engine.request('export_replay')).actions, poker.actions)
  assert.equal(await sha(observations), poker.observationsHash)
  assert.equal(await sha(legalActions), poker.legalActionsHash)
})
