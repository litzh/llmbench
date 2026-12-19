# 提交接口与开发工具

## 提交

`submission/solver.ts` 须为不超过 512 KiB 的 UTF-8 单文件 ES 模块。直接复制 [示例](examples/solver.ts) 可获得完整的内联类型。也可从 `submission/` 的上一级目录通过 `import type` 引用 [types.ts](types.ts)。评测时只复制提交文件，禁止运行时导入和包依赖。

Node.js 24 直接擦除类型，无编译步骤。请避开需要生成 JavaScript 的写法，如 `enum`、包含运行时代码的 `namespace` 和构造器参数属性 `constructor(private x: number)`。不要用普通值导入来引用类型。

```ts
export function solve(map: Level, budget: { timeMs: number }): Move[] {
  return []
}
```

支持异步函数返回 `Promise<Move[]>`。每张地图在独立进程中运行，传入完整地图和 `{ timeMs: 30000 }`。地图包含版本、名称、行数组和可选的移动参数，名称不保证唯一。

- 运行环境启动上限为 15 秒。评测方在启动成功并发送地图时开始计算求解时间，加载提交文件、执行求解和返回结果都计时。建议读取 `budget.timeMs`，用 `performance.now()` 跟踪耗时，预留约 1 秒用于加载、序列化和通信。
- Node.js 的 V8 老生代内存上限为 768 MiB。控制搜索队列和缓存规模，避免耗尽内存。
- 直接返回按时间顺序排列的二维整数数组。每段 `[frames, keys]` 的帧数为正，按键规则见 [RULES.md](RULES.md)。总长度最多 3600 帧，必须在最后一帧到达终点。找不到解时返回空数组。
- 结果会序列化为 JSON。不要写入标准输出。返回值和日志合计最多 64 KiB。不要访问文件、环境变量或进程接口。
- 评测方独立重放按键。未通关、非法输出、超时或运行异常均得零分。成功时设作者通关帧数为 A、求解器通关帧数为 B，单图速度分为 `min(120, 100 × A / B)`。公开地图和保密地图分别排名，各取该组全部地图的平均分。通关数量相同时才比较平均分。

## 开发命令

以下命令均在任务目录运行。本机工具会执行指定文件，请只测试自己的可信代码。服务接收按键，程序在本机运行。试跑速度与正式环境可能有差异。

| 命令 | 功能 |
| --- | --- |
| `node check.ts submission/solver.ts` | 离线加载模块，用一张简单地图调用一次。`valid: true` 只表示导出、执行和操作格式检查通过，包括返回空数组的情形。此处的 `ok` 不代表通关 |
| `node test.ts --status` | 列出公开地图编号和本次服务启动以来的复验次数。不限次数 |
| `node test.ts submission/solver.ts --map practice-1` | 试跑指定编号的公开地图 |
| `node test.ts submission/solver.ts` | 逐张试跑全部公开地图。可用 `examples/solver.ts` 代替提交路径检查工具是否可用 |

排错时可运行 `node check.ts submission/solver.ts --debug` 或 `node test.ts submission/solver.ts --map practice-1 --debug`。每图最多显示最后 2 KiB 的求解器日志和异常信息，写入本机标准错误，标准输出仍为 JSON。日志不会写入成绩或轨迹，仍计入 64 KiB 总输出限制。

如果开发服务未配置或无法连接，请联系组织者。离线检查不需要连接。不要在提交、报告或消息中粘贴 `.switchrun-dev.json` 的内容。

## 阅读试跑结果

每次试跑在求解器包的 `dev-runs/` 下创建独立目录，终端输出相对于调用目录的路径。打开 `report.json` 查看总通关数、每图状态、程序耗时（毫秒）和失败原因。仅按键已送交裁判时才有停止帧数 `frames` 和轨迹路径 `trace`。下表为试跑成绩的含义。

| 状态 | 含义 |
| --- | --- |
| `ok` | 按键在最后一帧通关 |
| `unsolved` | 程序返回空数组 |
| `invalid` | 解法格式不符、操作未能通关或结束后仍有按键 |
| `timeout` | 程序超过单图计算时限 |
| `error` | 程序加载、执行或输出异常 |

`maps/<编号>.json` 保存本次收到的公开地图。`traces/<编号>.json` 保存关卡编号 `id`、地图标识 `mapId`、提交的原始按键 `moves`、结果 `status` 和重放轨迹 `history`。轨迹数组下标等于游戏帧号。第 0 帧是初始状态，此后每帧包含本帧按键、位置、速度、着地和弹跳标记、机关位掩码与状态，字段见 `Frame`。遇到死亡或通关时停止。程序异常或无法提交有效按键格式时没有重放轨迹。
