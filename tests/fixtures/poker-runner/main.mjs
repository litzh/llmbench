import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'

const [, , testCase, argument] = process.argv
assert.equal(argument, 'one argument')
assert.ok(existsSync('agent.json'))
assert.equal(process.env.POKER_TEST_PRIVATE, undefined)
let nextId = 1
let previews = 0
for await (const line of createInterface({ input: process.stdin })) {
  assert.doesNotMatch(line, /DEMO29|not-part-of-decide|POKER_TEST_PRIVATE/)
  const message = JSON.parse(line)
  const { type, id, actions, observation, previews: results } = message
  assert.equal(id, nextId)
  const send = (fields) => console.log(JSON.stringify({ id, ...fields }))
  if (type === 'preview') {
    assert.deepEqual(results, [
      { hidden: true },
      { hidden: false, baseChips: 20, scoringIndices: [0] },
    ])
    previews++
    if (previews < 4 || testCase === 'preview-limit') send({ preview: [[1], [0]] })
    else {
      send({ action: { type: 'PLAY_HAND', indices: [0] } })
      nextId++
      previews = 0
    }
    continue
  }
  assert.equal(type, 'decide')
  assert.deepEqual(Object.keys(message).sort(), ['actions', 'id', 'observation', 'type'])
  for (const key of ['seed', 'debug', 'drawPile', 'fullDeck']) assert.ok(!(key in observation))
  assert.equal(observation.terminal, false)
  if (observation.phase === 'BLIND_SELECT') {
    assert.deepEqual(actions, [{ type: 'SELECT_BLIND' }])
    if (testCase === 'preview-phase') send({ preview: [[0]] })
    else send({ action: actions[0] })
    nextId++
    continue
  }
  assert.deepEqual(observation.hand[1], { faceDown: true })
  assert.deepEqual(
    actions.map((a) => a.type),
    ['PLAY_HAND', 'SORT_HAND'],
  )
  assert.deepEqual(actions[0].availableIndices, [0, 1])
  if (testCase === 'invalid' && observation.money === 4) {
    send({ action: { type: 'PLAY_HAND', indices: [9] } })
  } else if (testCase === 'slow-preview' && observation.money === 4) {
    send({ preview: [[0]] })
  } else if (testCase === 'engine-error') send({ action: actions[1] })
  else if (testCase === 'wrong-id') send({ id: id + 1, action: actions[1] })
  else if (testCase === 'preview-invalid') send({ preview: [[9]] })
  else if (testCase === 'preview-large') send({ preview: Array(1001).fill([0]) })
  else if (testCase === 'mixed') send({ action: actions[1], preview: [[1], [0]] })
  else if (testCase === 'malformed') console.log('not JSON')
  else if (testCase === 'crash') process.exit(3)
  else if (testCase === 'timeout') {
    await wait(2000)
    send({ preview: [[1], [0]] })
  } else send({ preview: [[1], [0]] })
}
if (testCase === 'extra-output') console.log('unexpected trailing output')
