# Poker Rogue 公开对照组 · 评测方参考

这份文件供评测方核验引擎和成绩。向参测模型提供独立工作目录和包内提示词。策略按任务包内 `GUIDE.md` 处理 `decide` 和 `preview`，无需实现下面的引擎接口。引擎版本为 `0.1.0`，协议版本为 `1.0`。

## 开发阶段

下载 [LLMBench](https://github.com/litzh/llmbench)，安装 Node.js 24 或更高版本。在仓库根目录执行 `npm ci --ignore-scripts` 下载[锁定的游戏包](https://github.com/litzh/poker/tree/6b7678c734b2508de19bc43e28fe3f11c87fb581)，无需另行克隆。首次使用时自动在本地编译，也可运行 `npm run build:poker` 提前构建。

运行 `npm run poker:serve` 并保持服务开启。在另一个终端从仓库根目录执行 `cd runs/poker-local` 和 `node test.mjs ./examples --games 1`。详见[本地试跑和评测指南](https://github.com/litzh/llmbench/blob/master/tools/poker-rogue/README.md)。

为参测模型准备独立服务时，改用以下命令并保持服务开启。

```sh
npm run poker:serve -- --model demo --workspace runs/demo
```

确认服务的 `taskVersion` 为 2。只开放 `runs/demo/` 给对应模型。模型可以从 `RULES.md` 查阅规则，用 `node catalog.mjs` 浏览图鉴，需要查表时用 `node catalog.mjs --copy ./submission` 将八份 JSON 带入提交目录。这些操作均可离线执行。

在该目录执行 `node test.mjs --status` 和 `node test.mjs ./submission --games 100` 可查询额度并试跑。命令只连接本机回环地址。单独的 ZIP 不含连接凭据。服务不向模型提供引擎或种子。

每个模型使用固定 ID，累计最多 1,000 局。批次开始时一次扣除，中断、超时和策略异常都计入。重启时沿用该 ID 和原有 `runs/poker-dev/` 计数库。开发与正式种子不重叠。完成开发后停止服务，收回 `submission/`。

## 运行和导入

在已安装依赖的仓库根目录运行评测。工具优先使用 `--engine` 指定的目录，其次读取 `ENGINE_ROOT`，两者均未设置时使用锁定依赖。先审查提交的启动命令、源码和依赖，在隔离、离线的环境执行。下列命令假设提交在 `runs/demo/submission/`。每次使用新的输出目录。

```sh
npm run poker:check -- runs/demo/submission
npm run poker -- --agent runs/demo/submission --mode paired --out runs/demo-paired
```

第一步免费验证离线协议，第二步固定跑 1,000 局正式对照。在「导入策略成绩」选择 `runs/demo-paired/results.json`。`report.json` 可能包含程序日志，只留在本地。详细流程见仓库内 `tools/poker-rogue/README.md`。

## 本地通信

单个进程同时维护一个对局。每条 UTF-8 请求独占一行，写完换行并刷新输入，读取一行 JSON 响应后再继续。检查响应 `id` 是否与请求一致。`ok` 为真时读取 `result`，否则检查 `error.code`。所有数组下标从 0 开始。

以下为评测端验证首手的请求序列。对局初始化、重置和退出由评测端管理。参评策略只接收当前玩家视角的观察、合法候选和预览结果，不能访问进程、种子、文件或内部状态。

```jsonl
{"id":1,"method":"hello"}
{"id":2,"method":"reset","params":{"seed":"TEST1234","deck":"b_red","stake":"stake_white","challenge":null,"unlocks":"all","observation":"player","allowCheats":false,"allowSimulation":false,"persist":false,"endless":false,"maxSteps":10000}}
{"id":3,"method":"step","params":{"action":{"type":"SELECT_BLIND"}}}
{"id":4,"method":"legal_actions","params":{"expand":true,"limit":1000}}
{"id":5,"method":"preview","params":{"hands":[[0,1,2,3,4]]}}
{"id":6,"method":"step","params":{"action":{"type":"PLAY_HAND","indices":[0,1,2,3,4]}}}
{"id":7,"method":"close"}
```

第 6 条响应的 `result.stats.bestHandScore` 应为 116。正式跑局时应持续决策，直到观察中的 `terminal` 为真，再重置或退出。

## 决策循环

1. `reset` 直接返回首次观察。检查 `phase`、`ante`、`round`、`money`、`hand`、`jokers`、`activeBlind`、`roundScore`、`handsLeft` 和 `discardsLeft`。背面牌可能没有点数或花色。
2. 示例用 `expand:true` 查看具体候选。统一评测器使用默认的紧凑形式，`PLAY_HAND` 和 `DISCARD` 给出选牌约束。如果 `hasMore` 为真，把 `nextOffset` 作为下次查询的 `offset`。合并所有页后发送给策略，动作执行后重新查询。
3. `preview` 可以批量预览至多 1,000 种手牌组合。结果 `previews` 中的 `hidden:true` 表示不可见。可见时可以读取 `handName`、`baseChips`、`baseMult` 和 `scoringIndices`。预览仅显示基础信息。
4. 从候选中选择动作并由评测端执行 `step`。选关可选择挑战或跳过，出牌时可打牌或弃牌。结算后可购买商品、打开卡包或离开商店。按当前候选处理特殊阶段，避免反复排序。
5. 读取 `result.observation`、`result.events` 和 `result.stats`，优先检查终局。记录历次观察的最高底注，通关后按 8 封顶。将策略内部随机源与游戏随机源分开。运行策略时禁止联网、模型调用、回滚、模拟和作弊。

## 成绩文件

使用评测器自动生成逐局 JSON。顶层只允许下列字段。

- `version` 为数字 1，`suite` 为 `paired-1000-v1`，`engine` 为 `0.1.0`。
- `strategy` 为策略名称，最多 100 个字符。不要写入本机路径、账号或凭据。
- `games` 按模板种子顺序提供 1,000 条记录。每局独立重置，失败和中断也占用一个位置。

示例取自贪心策略首局。

```json
{"seed":"TEST1234","status":"loss","peakAnte":3,"round":7,"steps":55,"bestHandScore":2704,"bossesDefeated":2,"invalidActions":0}
```

`peakAnte` 为历史最高底注（1 至 8），`round` 为终止轮次，`steps` 为已执行动作数，`bestHandScore` 为最高单手得分，`bossesDefeated` 为击败首领数，`invalidActions` 为非法动作数。

正常结束标记 `win` 或 `loss`。其他允许的状态为 `timeout`、`invalid_action`、`step_limit`、`agent_error`、`engine_error`、`protocol_error`、`client_error`。程序异常时填写最后已知的有效进度。网页从逐局数据汇总成绩，导入文件不含总分或回放。
