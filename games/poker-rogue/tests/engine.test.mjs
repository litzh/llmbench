import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  GameEnvironment,
  GameError,
  catalog,
  consumableTargets,
  createJokerInstance,
  createRun,
  getBaseAnteChips,
  getGameData,
  getPlanetIdForHand,
} from 'poker-rogue-engine'
import manifest from 'poker-rogue-engine/package.json' with { type: 'json' }

const seed = 'TEST1234'
const select = { type: 'SELECT_BLIND' }
const play = { type: 'PLAY_HAND', indices: [0, 1, 2, 3, 4] }

test('模块入口提供规则、牌库和目录', () => {
  const data = getGameData()
  assert.equal(data.jokers.length, 150)
  assert.equal(catalog({ category: 'decks' }).items.length, data.decks.length)
  const run = createRun({ seed })
  assert.equal(createJokerInstance(run, 'j_joker').id, 'j_joker')
  assert.equal(getBaseAnteChips(1, run.config.stakeId), 300)
  assert.equal(getPlanetIdForHand('High Card'), 'c_pluto')
  assert.deepEqual(consumableTargets('c_pluto'), [0, 0])
})

test('模拟不改变当前局，恢复快照后复现计分，重新开局使旧快照失效', () => {
  const game = new GameEnvironment()
  const config = { seed, allowSimulation: true, observation: 'omniscient' }
  const initial = game.request('reset', config)
  const predicted = game.request('simulate', { action: select })
  assert.deepEqual(game.request('observe'), initial)
  assert.deepEqual(game.request('step', { action: select }), predicted)
  const snapshot = game.request('snapshot')
  const result = game.request('step', { action: play })
  assert.equal(result.stats.bestHandScore, 116)
  assert.deepEqual(game.request('restore', snapshot), predicted.observation)
  assert.deepEqual(game.request('step', { action: play }), result)
  assert.deepEqual(game.request('reset', config), initial)
  assert.throws(
    () => game.request('restore', snapshot),
    (error) => error instanceof GameError && error.code === 'NOT_FOUND',
  )
})

test('JSON Lines 服务从独立目录运行，可从坏请求恢复，观察和合法动作与模块一致', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'poker-rogue-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const server = join(import.meta.dirname, '..', manifest.bin[manifest.name])
  const messages = [
    { id: 1, method: 'hello' },
    { id: 2, method: 'reset', params: { seed } },
    { id: 3, method: 'legal_actions' },
    { id: 4, method: 'step', params: { action: select } },
    { id: 5, method: 'save', params: { name: 'example' } },
    { id: 6, method: 'step', params: { action: play } },
    { id: 7, method: 'load', params: { name: 'example' } },
    { id: 8, method: 'close' },
  ]
  const input = ['{', ...messages.map((message) => JSON.stringify(message)), ''].join('\n')
  const processResult = spawnSync(process.execPath, [server], {
    cwd,
    input,
    encoding: 'utf8',
    timeout: 10000,
    env: { ...process.env, POKER_ROGUE_SAVE_DIR: cwd },
  })
  assert.equal(processResult.status, 0, processResult.stderr)
  const [error, ...replies] = processResult.stdout
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(error.error.code, 'INVALID_JSON')
  assert.equal(replies.length, messages.length)
  assert.equal(replies[0].result.protocolVersion, '1.0')
  const game = new GameEnvironment()
  for (const [i, { id, method, params }] of messages.entries()) {
    const reply = replies[i]
    assert.equal(reply.id, id)
    assert.equal(reply.ok, true)
    if (method === 'save') assert.deepEqual(reply.result, params)
    else if (method === 'load') assert.deepEqual(reply.result, replies[3].result.observation)
    else assert.deepEqual(reply.result, JSON.parse(JSON.stringify(game.request(method, params))))
  }
})
