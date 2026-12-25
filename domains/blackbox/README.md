# BlackBox 题型与旧版协议

`@llmbench/blackbox` 提供 `createBlackboxQuestionType`、有限域规则编译和可选程序验证。宿主将受信任的谜题实例传入题型工厂，再用 `createQuestionRegistry` 注册。规则名称只在当前宿主的映射中解析。参考[主仓装配](../../packages/catalog/index.ts)与[出题指南](../../packages/questions/README.md#黑盒探索)。

## 规则、试卷和复判

- 主仓沿用 `01` 和 `02` 生成原有候选池，分别注册为 `holes` 和 `histogram`。旧题源文件包含导入路径，其内容参与旧版摘要计算。[原导入路径](../../packages/engine/blackbox/puzzles.ts)保留兼容入口。
- 题型和旧版共用 [issueExamples](protocol.ts)。已查询的输入由最接近的未用候选项替换，距离相同时按备用池顺序决定。复判时根据本地规则重新计算查询输出和正式、隐藏两组输入。
- 有限域自定义规则由 [compileRule](custom-rule.ts) 在沙箱中正反两次遍历。源文件不得直接提交编译表。静态站加载已经编译的规则时，通过题目目录验证题面、规则和评分摘要。
- [可选程序验证](blackbox-program.ts)只给沙箱提供测试输入，在宿主中比较结果。程序复测和预测得分各自计算。

## 旧版公共入口

| 入口 | 用途 |
| --- | --- |
| `@llmbench/blackbox/puzzles` | 定义及验证谜题、生成候选池 |
| `@llmbench/blackbox/protocol` | 查询、领卷、模型工具往返 |
| `@llmbench/blackbox/record`、`@llmbench/blackbox/version` | 历史快照校验与兼容判定 |
| `@llmbench/blackbox/forge`、`@llmbench/blackbox/selftest` | 工坊校验与自测协议 |
