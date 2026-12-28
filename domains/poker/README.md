# Poker Rogue 评测接入

[独立游戏](https://github.com/litzh/poker)提供规则、自动对局和回放。主仓维护正式评测的种子、局数和成绩统计。

- [`@llmbench/poker/suite`](suite.ts) 提供评测集、任务版本、引擎版本和有序种子。仅需元数据的命令使用这个入口，启动时无需加载游戏。
- [`@llmbench/poker`](results.ts) 提供同一组元数据和成绩接口。`parsePoker` 核对每局结构、种子顺序及版本，`summarizePoker` 根据逐局记录汇总。

提交检查、配额和复测仍由[本地服务](../../packages/local/poker.ts)和[发布服务](../../packages/publishing/poker-formal.ts)负责。旧入口 `@llmbench/engine/poker-suite`、`@llmbench/engine/poker` 继续转发。
