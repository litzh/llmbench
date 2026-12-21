import { readFileSync } from 'node:fs'
import type { Bot } from '../battle.ts'

export const initMs = 3000
export const turnMs = 30
export const maxBytes = 512 * 1024
const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')
// These three modules have no external dependencies. Bundle their source for
// download and run the same bytes inside the participant's isolated process.
export const sdk =
  ['../../game.ts', '../maps.ts', '../battle.ts']
    .map((name) => read(name).replace(/^import .*$/gm, ''))
    .join('\n') +
  `
export type Config = {side: Side; seed: number; timeMs: number}
export type Observation = Snapshot & {lastInputs: Pair<number[]>}
export type Budget = {timeMs: number}
`

const builtins = read('../agents.ts')
  .replace(/from '[^']+'/g, "from './sdk.ts'")
  .replace('export function init(', 'function createAgent(')
export function opponentSource(bot: Bot) {
  return (
    builtins +
    `
let agent: Agent
export function init(map: Arena, config: {side: Side}) {
  agent = createAgent('${bot}', map, config.side)
}
export function act(state: Snapshot, budget: {timeMs: number}) {
  return agent.act(state, budget)
}
`
  )
}

export const example = `import { RIGHT, RUN, JUMP, TURN, type Arena, type Config, type Observation, type Budget } from './sdk.ts'
let side: 0 | 1
export function init(map: Arena, config: Config) {
  side = config.side
}
export function act(state: Observation, budget: Budget): number[] {
  const me = state.players[side]
  const jump = me.grounded && !(me.input & JUMP)
  return Array(TURN).fill(RIGHT | RUN | (jump ? JUMP : 0))
}
`

const physics = read('../../kit/RULES.md').replace(/^程序返回有序数组.*$/m, '')
export const rules = `# SwitchRun Arena · 双人竞速 v1

每场重置策略。两名选手互相穿透，分别在 map.lanes[0] 和 map.lanes[1] 上从 S 出发前往各自的 G。位置、机关和按键公开。双方在同一帧读取相同局面，同时决定接下来 6 帧的输入，不能预知对方本轮的操作。每帧先按照旧机关计算双方接触，再按位或合并开关，同色只翻转一次，最后同时结算支撑、死亡、到达。

死亡后等待 90 帧在自己的起点复活，地图、机关和计时继续，复活后的下一轮恢复决策。revive[i] 为复活目标帧，存活时为 0。lastInputs 是两边上一轮的按键，首轮为两个空数组。先抵达者胜，同帧抵达或 3600 帧均未到达则平局。每种地图和对手都交换出生位各跑一局。胜 3 分，平 1 分，负 0 分。

SDK 的 start(map) 创建初态，simulate(map, state, [p1Key, p2Key]) 同时推进双方一帧并返回新状态。step 只演算单人。下面是基础物理规则，双人结算以上述规则和 simulate 为准。

${physics}`

export function task(base: string) {
  return `# SwitchRun Arena · 参测任务

编写单文件 TypeScript 策略 agent.ts，尽量提高与三位内置对手换边对战的积分。此地址包含你的专用凭据，请勿分享或写入源码。无需项目仓库。先下载规则、SDK 和可运行示例。

\`\`\`sh
BASE='${base}'
curl -fsS "$BASE/rules" -o RULES.md
curl -fsS "$BASE/sdk" -o sdk.ts
curl -fsS "$BASE/example" -o agent.ts
curl -fsS "$BASE/maps"
curl -fsS "$BASE/opponents"
# 修改 agent.ts 后，检查初始化和首轮决策，然后进行指定对局
curl -sS --data-binary @agent.ts "$BASE/check"
curl -sS --data-binary @agent.ts "$BASE/test?opponent=Tactician&map=bridges"
# 上传当前源码，跑全部 3 图 × 3 对手 × 2 边
curl -sS --data-binary @agent.ts "$BASE/test"
# 将下方 ID 替换为返回值，轮询至 completed 或 failed
curl -sS "$BASE/results/TEST_ID"
curl -sS "$BASE/replays/MATCH_ID"
# 选定一次完整且成功的 18 场测试后，仅提交一次
curl -sS -H 'Content-Type: application/json' -d '{"testId":"TEST_ID"}' "$BASE/submit"
\`\`\`

仅支持 Node 24 可擦除的 TypeScript 语法，可从 './sdk.ts' 导入。导出两个同步函数，按场保持内存。init(map: Arena, config: Config) 只调用一次，config.side 是 0 或 1，config.seed 默认 0，初始化限 ${initMs} ms。act(state: Observation, budget: Budget): number[] 每轮返回恰好 6 个整数，0 到 15，禁止同时左右。每轮决策限 ${turnMs} ms CPU 时间，另设 200 ms 墙钟保护。可用 performance.now() 估计实际经过的毫秒数。超时、异常、非法输入会终止整次测试。源码上限 512 KiB，每场独立进程，V8 老生代上限 256 MiB，不提供文件、网络、Node API 或动态代码生成。check 不做静态类型检查。

POST /test 接收源码原文，可选 map、opponent、seed（无符号 32 位整数），每次自动换边。完整提交须使用全部地图、对手和默认种子。GET /results 查看本会话历史，GET /results/TEST_ID/source 取回原始代码。GET /replays/MATCH_ID 返回按键、事件和逐帧状态，可用 ?from=0&to=120 限定帧区间。GET /submission 查看已冻结记录。提交后只读，不能撤销。也可以去掉 /s/凭据 前缀，改用 Authorization: Bearer 凭据。
`
}
