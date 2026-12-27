import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { arenas } from 'switch/run/duel/maps'
import { bots, replay, type Match } from 'switch/run/duel/battle'

test('三图双循环录像逐帧复验，所有有序对各出现一次，拒绝截断或多余输入', () => {
  const matches: Match[] = JSON.parse(readFileSync('content/switchrun-arena/replays.json', 'utf8'))
  assert.equal(matches.length, 18)
  for (const map of arenas) {
    for (const a of bots)
      for (const b of bots) {
        if (a === b) continue
        const pair = matches.filter((m) => m.map === map.id && m.bots[0] === a && m.bots[1] === b)
        assert.equal(pair.length, 1)
        const { history, end } = replay(map, pair[0])
        assert.equal(history.length, end.frame + 1)
        for (const s of history)
          assert.ok(s.players.every((p) => p.frame === s.frame && p.mask === s.mask))
      }
  }
  const match = matches[0]
  const extra = structuredClone(match)
  extra.inputs.forEach((m) => m.push([1, 0]))
  assert.throws(() => replay(arenas[0], extra), /多余/)
  const short = structuredClone(match)
  short.inputs.forEach((m) => m.at(-1)![0]--)
  assert.throws(() => replay(arenas[0], short), /不完整|时长/)
})
