// Developer only. The task pack contains the observations, never the engine.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { engineRoot } from './session.mjs'

const { values } = parseArgs({ options: { engine: { type: 'string' }, check: { type: 'boolean' } } })
const local = pathToFileURL(resolve(engineRoot(values.engine), 'src/environment/index.ts'))
const { GameEnvironment } = await import(local)
const env = new GameEnvironment()
const ask = (method, params) => env.request(method, params)
const open = (challenge = null) =>
  ask('reset', {
    seed: 'DEMO296',
    challenge,
    observation: 'player',
    deck: 'b_red',
    stake: 'stake_white',
    unlocks: 'all',
    allowCheats: false,
    allowSimulation: false,
    persist: false,
    endless: false,
  })

function* pages(params) {
  let offset = 0
  do {
    const page = ask('legal_actions', { ...params, offset, limit: 1000 })
    yield page.actions
    offset = page.nextOffset
  } while (offset !== null)
}

function previewTable() {
  const table = {}
  // Only store combinations. Check that restoring the requested order of scoring
  // indices agrees with the engine for every permutation of each sample hand.
  for (const ordered of [false, true]) {
    for (const page of pages({ type: 'PLAY_HAND', expand: true, ordered })) {
      const hands = page.map((a) => a.indices)
      const { previews } = ask('preview', { hands })
      hands.forEach((indices, i) => {
        const key = indices.toSorted((a, b) => a - b).join(',')
        const preview = previews[i]
        if (!ordered) table[key] = preview
        else {
          const sample = table[key]
          const expected = sample.hidden
            ? { hidden: true }
            : {
                ...sample,
                scoringIndices: indices.filter((n) => sample.scoringIndices.includes(n)),
              }
          assert.deepEqual(preview, expected)
        }
      })
    }
  }
  return table
}

function sample() {
  const observation = ask('observe')
  assert.equal(observation.observation, 'player')
  for (const key of ['seed', 'drawPile', 'fullDeck', 'debug']) assert.ok(!(key in observation))
  const actions = [...pages({})].flat()
  const scene = { observation, actions }
  if (observation.phase === 'PLAYING_BLIND') scene.previews = previewTable()
  return scene
}

function collect(challenge, moves) {
  open(challenge)
  const scenes = [sample()]
  for (const action of moves) {
    ask('step', { action })
    scenes.push(sample())
  }
  return scenes
}

const select = { type: 'SELECT_BLIND' }
const regular = collect(null, [
  select,
  { type: 'PLAY_HAND', indices: [0, 1, 3, 5, 6] },
  { type: 'CASH_OUT' },
  { type: 'BUY_SHOP_CARD', index: 0 },
  { type: 'BUY_SHOP_PACK', index: 0 },
  { type: 'PICK_PACK_CHOICE', index: 0 },
  { type: 'NEXT_ROUND' },
  select,
])
assert.equal(regular[2].observation.phase, 'CASH_OUT')
assert.equal(regular[3].observation.money, 10)
assert.equal(regular[5].observation.phase, 'BOOSTER_PACK')
assert.equal(regular[8].observation.money, 3)
assert.ok(regular[8].actions.some((a) => a.type === 'USE_CONSUMABLE' && a.targets?.length === 3))
open()
ask('step', { action: select })
const { events } = ask('step', { action: { type: 'PLAY_HAND', indices: [0, 1, 3, 5, 6] } })
assert.equal(events.find((e) => e.type === 'HAND_SCORED').handScore, 308)

const hidden = collect('c_xray_1', [select])
assert.deepEqual(hidden[1].previews['0'], { hidden: true })
assert.deepEqual(hidden[1].observation.hand[0], { faceDown: true, forceSelected: false })
const result = JSON.stringify({ regular, hidden }, null, 2) + '\n'
const file = new URL('kit/fixtures/scenes.json', import.meta.url)
if (values.check) {
  if (readFileSync(file, 'utf8') !== result) throw new Error('离线样例与引擎返回的观察或预览不符')
} else {
  mkdirSync(new URL('.', file), { recursive: true })
  writeFileSync(file, result)
}
console.log('通过真实局面、手牌预览和同花得分检查')
