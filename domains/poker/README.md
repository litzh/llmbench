# Poker Rogue 评测接入

[独立游戏](https://github.com/litzh/poker)提供规则、自动对局和回放。主仓维护正式评测的种子、局数和成绩统计。

- [`@llmbench/poker/suite`](suite.ts) 提供评测集、任务版本、引擎版本和有序种子。仅需元数据的命令使用这个入口，启动时无需加载游戏。
- [`@llmbench/poker`](results.ts) 提供同一组元数据和成绩接口。`parsePoker` 核对每局结构、种子顺序及版本，`summarizePoker` 根据逐局记录汇总。

提交检查、配额和复测仍由[本地服务](../../packages/local/poker.ts)和[发布服务](../../packages/publishing/poker-formal.ts)负责。旧入口 `@llmbench/engine/poker-suite`、`@llmbench/engine/poker` 继续转发。

## Web Harness 直接闯关

[`@llmbench/poker/challenge`](challenge/index.ts) 从引擎目录加载挑战。每个 Web Harness 任务只对应一项挑战。站点按挑战、题库版本和模型连接配置分别保存尝试。求解器使用的公开种子、开发额度和千局复测不参与这项评测。

- [对局](challenge/game.ts) 固定玩家视角，禁止作弊和模拟分支。随机种子由宿主生成，结束前不会出现在工具返回或阶段材料里。每次合法开局立即写入尝试，首次随机胜利后锁定。指定种子的练习只累计次数。
- [工具与调度](challenge/task.ts) 通过 `runHarnessCase` 运行。仅在可开局时提供 `poker_start`，比赛中使用 `poker_act`、`poker_legal`、`poker_preview` 和 `poker_abandon`。图鉴、已结束对局和跨局笔记通过 `poker_guide`、`poker_review` 和 `poker_note` 访问。只保留近期对话，段末的文字小结可传入下一段，不影响判分。
- [网页运行器](../../apps/site/src/components/poker/play.ts) 在支持 Web Locks 的浏览器中避免多个标签页同时调用同一实验的模型，每轮保存时再检查进度是否已被修改。恢复时由引擎重放种子和实际操作。导出的个人存档包含续跑所需的种子、操作和笔记，不含连接地址和 API Key。外部文件能核验对局结果，无法证明种子是否随机或尝试是否被删减。
- [自动测试](../../tests/poker-challenge.test.ts) 使用真实牌局验证打过第八底注、跨段续跑和练习不结算。运行 `node --test tests/poker-challenge.test.ts`。构建站点后可用 `npm run test:browser -- tests/poker-challenge.spec.ts` 验证交互。
