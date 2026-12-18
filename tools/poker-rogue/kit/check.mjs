import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parseManifest, start } from './process.mjs'

function requireValue(condition, message) {
  if (!condition) throw new Error(message)
}

function checkIndices(rule, indices) {
  requireValue(
    rule &&
      Array.isArray(indices) &&
      indices.length >= rule.minCards &&
      indices.length <= rule.maxCards &&
      new Set(indices).size === indices.length &&
      indices.every((i) => rule.availableIndices.includes(i)) &&
      rule.requiredIndices.every((i) => indices.includes(i)),
    '选牌数量、下标或强制选牌不符合约束',
  )
}

function preview(scene, hand) {
  checkIndices(
    scene.actions.find((a) => a.type === 'PLAY_HAND'),
    hand,
  )
  const sample = scene.previews[hand.toSorted((a, b) => a - b).join(',')]
  requireValue(sample, '样例缺少此预览')
  if (sample.hidden) return { hidden: true }
  return { ...sample, scoringIndices: hand.filter((i) => sample.scoringIndices.includes(i)) }
}

function checkAction(actions, action) {
  if (action?.type === 'PLAY_HAND' || action?.type === 'DISCARD') {
    requireValue(Object.keys(action).sort().join() === 'indices,type', '请仅返回 type 和 indices')
    checkIndices(
      actions.find((a) => a.type === action.type),
      action.indices,
    )
  } else {
    requireValue(
      actions.some((item) => isDeepStrictEqual(item, action)),
      '动作不在当前候选中，请保留原始字段和下标',
    )
  }
}

async function decide(agent, scene, id, deadline) {
  const { observation, actions } = scene
  let request = { type: 'decide', id, observation, actions }
  for (let calls = 0; ; calls++) {
    const reply = await agent.exchange(request, deadline)
    requireValue(reply?.id === id, '回复的 id 与请求不符')
    requireValue(Object.keys(reply).length === 2, '回复只含 id 和 action 或 preview')
    if (Object.hasOwn(reply, 'action')) {
      checkAction(actions, reply.action)
      return calls
    }
    requireValue(observation.phase === 'PLAYING_BLIND' && calls < 4, '当前阶段不能预览或已达到 4 次上限')
    const hands = reply.preview
    requireValue(
      Array.isArray(hands) && hands.length >= 1 && hands.length <= 1000,
      'preview 需要 1–1000 组下标',
    )
    request = { type: 'preview', id, previews: hands.map((hand) => preview(scene, hand)) }
  }
}

function checkFixtures({ regular, hidden }) {
  const flush = preview(regular[1], [0, 1, 3, 5, 6])
  requireValue(
    Object.keys(regular[1].previews).length === 218 &&
      flush.handName === 'Flush' &&
      flush.baseChips === 35 &&
      flush.baseMult === 4,
    '首手同花预览校验失败',
  )
  const pair = preview(regular[1], [5, 4, 0])
  requireValue(
    pair.handName === 'Pair' && isDeepStrictEqual(pair.scoringIndices, [5, 4]),
    '计分牌顺序校验失败',
  )
  requireValue(isDeepStrictEqual(preview(hidden[1], [0, 1]), { hidden: true }), '背面牌预览校验失败')
}

async function run(cwd, command, label, scenes) {
  let id = 0,
    calls = 0
  const begin = performance.now()
  const agent = start(command, cwd)
  try {
    for (const scene of scenes) {
      id++
      const deadline = Math.min(begin + 60000, id === 1 ? begin + 5000 : performance.now() + 1000)
      calls += await decide(agent, scene, id, deadline)
    }
    await agent.finish()
    console.log(label + '通过，' + id + ' 次决策，' + calls + ' 批预览')
  } catch (error) {
    if (agent.stderr()) console.error(agent.stderr())
    const phase = scenes[id - 1]?.observation.phase
    throw new Error(label + '第 ' + id + ' 步 ' + phase + '，' + error.message)
  } finally {
    agent.stop()
  }
}

try {
  requireValue(process.argv.length === 3, '用法：node check.mjs ./submission')
  const cwd = resolve(process.argv[2])
  const { name, command } = parseManifest(JSON.parse(readFileSync(join(cwd, 'agent.json'), 'utf8')))
  const data = JSON.parse(readFileSync(new URL('./fixtures/scenes.json', import.meta.url), 'utf8'))
  checkFixtures(data)
  await run(cwd, command, '阶段样例', data.regular)
  await run(cwd, command, '背面牌样例', data.hidden)
  console.log(name + ' 已通过离线协议检查。样例是固定局面，未计算对局成绩。')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
