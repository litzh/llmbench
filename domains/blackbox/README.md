# BlackBox 评测接入

[独立游戏](https://github.com/litzh/blackbox/tree/1434b959ee21eca0b7c463eb1b5ea7ef40a20276)提供规则、查询、领卷、计分、程序复测、Runner、工坊与回放。LLMBench 通过根依赖锁定同一版本。游戏自带 6 道示例，平台的 [42 道正式题](../../content/benchmarks/blackbox/puzzles/)由主仓独立维护。

- [题型工厂](blackbox.ts)把可信谜题、有限域规则和程序验证接入 Questions 与 Harness。规则名称只在当前宿主的映射中解析。参见[主仓装配](../../packages/catalog/index.ts)和[出题指南](../../packages/questions/README.md#黑盒探索)。
- [模型接入](protocol.ts)连接模型请求、工具调用和对话历史。游戏提供的 `runSession` 管理查询预算、领卷和一次性交卷。
- [网站](../../apps/site/src/components/blackbox/BlackBox.tsx)传入评测题库、模型与实验记录，复用 `blackbox/ui` 和浏览器 QuickJS。导入时先核对题库身份，再通过游戏包复判。
- [本地服务](../../packages/local/blackbox-sandbox.ts)为评分和工坊注入受限进程或 Docker 容器，并负责[审核与收录](../../packages/local/README.md#blackbox-工坊收录)。

## 兼容性

[Harness 规则表](../../packages/catalog/puzzles.ts) 按原始数字题号生成候选池。前两道分别注册为 `holes` 和 `histogram`，其余使用 `p03` 至 `p42`。批次划分在[评测接入层](puzzles.ts)维护，独立于题目本身的标签。旧题源码参与摘要计算，因此保留[原导入路径](../../packages/engine/blackbox/puzzles.ts)。题型与旧版协议共用 `blackbox/protocol` 的 `issueExamples`。已查询的输入由最接近的未用候选项替换，距离相同时按备用池顺序决定。

`blackbox/custom-rule` 的 `compileRule` 在沙箱中正反两次遍历有限域。静态站加载已编译规则时，通过题目目录验证题面、规则和评分摘要。`blackbox/program` 只将测试输入交给沙箱，由宿主比较结果。预测和程序复测分别计分。

现有调用方可继续使用 `@llmbench/blackbox` 的 `puzzles`、`protocol`、`record`、`version`、`forge`、`selftest` 子路径。独立游戏开发和依赖升级请参见[验证 BlackBox](../../docs/development/README.md#验证-blackbox)。
