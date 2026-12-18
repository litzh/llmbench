// 最小通信示例。只处理阶段切换和选牌约束，不做得分优化。
import { createInterface } from 'node:readline'

function candidates(rule) {
  const { requiredIndices, availableIndices, minCards, maxCards } = rule
  const order = [...requiredIndices, ...availableIndices.filter((i) => !requiredIndices.includes(i))]
  return [order.slice(0, maxCards), order.slice(0, minCards)]
}

let pending
function respond({ type, id, actions, previews }) {
  if (type === 'preview') {
    // 预览与发起查询的决策共用一个 id。背面牌可能缺少所有分数字段。
    if (pending?.id !== id) throw new Error('预览编号不匹配')
    const indices = pending.hands[previews[0].hidden ? 1 : 0]
    pending = undefined
    return { id, action: { type: 'PLAY_HAND', indices } }
  }
  const play = actions.find((action) => action.type === 'PLAY_HAND')
  if (play) {
    pending = { id, hands: candidates(play) }
    return { id, preview: pending.hands }
  }
  const action = actions.find((a) =>
    ['SELECT_BLIND', 'CASH_OUT', 'NEXT_ROUND', 'SKIP_PACK', 'END_RUN'].includes(a.type),
  )
  if (!action) throw new Error('未找到推进阶段的动作')
  return { id, action }
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const message = JSON.parse(line)
  process.stdout.write(JSON.stringify(respond(message)) + '\n')
}
