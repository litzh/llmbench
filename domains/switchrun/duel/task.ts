import { initMs, turnMs } from 'switch/run/runner'

export function task(base: string) {
  return `# Switch · Run Arena · 参测任务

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
