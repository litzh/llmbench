# Web Harness 通用题库

题目源文件在 [content/questions](../../../content/questions/)，预设题组在 [content/question-sets](../../../content/question-sets/)。题库构建、手动试玩、离线验证和复判均无需模型连接。实际测试及结果管理见 [Harness 工作台](../harness/README.md)。

## 添加一道题

在仓库根目录执行下面的命令。创建命令自动选择下一个题号，生成一套可验证的草稿。

```sh
npm run bench -- questions new --type static --title "正整数求和"
npm run bench -- questions list
```

假设新题号为 `Q0007`，编辑 `content/questions/Q0007/` 下的四个文件。

**question.yaml** 声明元数据、交卷格式和评分方式。目录名必须与 `id` 一致。题号从 `Q0001` 开始，至少四位，停用后保留原编号。新草稿使用 `status: draft`，进入网页题库时改为 `active`。省略状态表示启用，`retired` 表示停用。

```yaml
id: Q0007
version: 1
title: 正整数求和
type: static
tags: [math, arithmetic]
difficulty: 1
status: active
prompt: prompt.md
answer:
  type: integer
grading:
  type: exact
  source: grading.yaml
```

**prompt.md** 写题面。模板会根据答案类型和 Harness 的交卷方式添加说明。

```md
计算从 1 到 100 的正整数之和。
```

**grading.yaml** 写标准答案。省略 `grading.source` 时默认使用此文件。

```yaml
expected: 5050
```

**fixtures.yaml** 至少包含一个满分用例和一个格式正确但未得满分的反例。非法格式标记为 `valid: false`，无需指定分数。

```yaml
cases:
  - { name: 正确结果, answer: 5050, score: 1 }
  - { name: 少加一项, answer: 4950, score: 0 }
  - { name: 非数值, answer: hello, valid: false }
```

验证并在工作台试用。

```sh
npm run bench -- questions inspect Q0007
npm run bench -- questions test Q0007
npm run bench -- questions check
npm run data
```

`inspect` 查看编译后的题目和评分配置。`test` 用离线驱动运行指定题目，`check` 验证整个题库及所有离线交卷。所有状态的题目都参与用例校验。构建时只有启用的题目会进入网页目录。运行 `npm run dev` 时也会生成数据。修改题库文件后，重新生成数据并刷新页面。

## 答案与评分

交卷格式由 `question.yaml` 的 `answer` 声明，文本和工具交卷共用校验规则。工具提交时将值放在 `submit` 的 `answer` 中。直接文本交卷时，字符串、选项和大整数填写原文，其他类型使用 JSON。检查点只验证格式。

| 答案类型 | 用法 |
| --- | --- |
| `integer` | JavaScript 安全整数 |
| `bigint` | 十进制整数字符串，例如 `"12345678901234567890"`，除零以外不允许前导零。在 YAML 和 JSON 中保留引号 |
| `number` | 有限数值 |
| `boolean` | `true` 或 `false` |
| `string` | 非空文本 |
| `choice` | 用 `options: [A, B, C, D]` 给出可选字符串，区分大小写 |
| `array` | 用 `items` 声明元素格式，可用 `length` 固定长度 |
| `object` | 用 `properties` 声明各字段格式，字段全部必填，拒绝额外字段 |

数组和对象可以互相嵌套。具体规则见 [types.ts](types.ts) 和 [static.ts](static.ts)。

| 评分方式 | 规则 |
| --- | --- |
| `exact` | 对标准化后的值精确匹配。对象键顺序不影响匹配 |
| `numeric` | 允许误差取 `absolute` 和 `relative × 绝对值(expected)` 中的较大值。两项均默认为零 |
| `sequence` | 数组逐项比较，长度和顺序均须相同 |
| `set` | 无序比较数组，标准集合不允许重复元素 |
| `structured` | 逐字段显示比较结果，全部匹配得分 |
| `composite` | 按数组下标或对象字段独立计分。默认每项一分，可在评分文件中用 `weights` 为每项指定正权重。数组长度不符得零分 |

例如要对一个整数及一个选择题分别计分，在 `question.yaml` 中使用下面的声明。

```yaml
answer:
  type: object
  properties:
    count: { type: integer }
    option: { type: choice, options: [A, B, C] }
grading:
  type: composite
```

对应的 `grading.yaml` 可以采用不同权重，`fixtures.yaml` 的预期得分使用原始分值。

```yaml
expected: { count: 12, option: C }
weights: { count: 2, option: 1 }
```

## 附件和能力

图片题可参考 [Q0003](../../../content/questions/Q0003/question.yaml)。静态题支持 UTF-8 文本及 PNG、JPEG、WebP 图片，单个附件上限 8 MiB。路径相对于题目目录，必须在 `assets/` 内。脚本和工作区读取图片时获得 Base64 文本。

```yaml
assets:
  - { path: assets/image.png, type: image, delivery: model }
  - { path: assets/measurements.csv, type: text, delivery: javascript }
recommended: L3
requirements:
  minTurns: 3
  capabilities: [javascript]
restrictions:
  capabilities: [workspace]
  maxSeconds: 180
```

`model` 随题面输入，`javascript` 只向脚本的 `ASSETS` 提供，`both` 同时向两者提供，`workspace` 挂载为只读文件。脚本使用相对路径作为键，例如 `ASSETS['assets/measurements.csv']`。

`recommended` 是推荐档位。`requirements.capabilities` 列出必需能力，`restrictions.capabilities` 列出禁止能力。仅交付给 JS 或工作区的附件会自动要求相应能力和至少两轮。测试启动前会按实际配置检查这些约束。

## 黑盒探索

```sh
npm run bench -- questions new --type blackbox
```

可参考 [Q0005](../../../content/questions/Q0005/) 和 [Q0006](../../../content/questions/Q0006/)。通过 `implementation` 从 [已注册的题目规则](blackbox.ts) 中选择 `holes` 或 `histogram`。新增规则需要在代码中注册和审查。结果包不提供可执行的题型实现。

- `exploration.minQueries` 和 `maxQueries` 控制最低和最高查询次数。有效重复查询照常消耗额度。
- `paper.predictions` 和 `paper.verification` 分别指定预测数和程序验证数。领卷关闭查询，`paper.policy` 选择 `assisted` 保留辅助工具，或 `closed` 关闭全部工具并要求文本交卷。
- 答案为 `{"answers":[...]}`，可选 `program` 字段提供定义同步函数 `solve(input)` 的 JavaScript 源码。预测得分和程序复测指标独立。
- 黑盒用例使用 `queries` 固定探索输入，`cases` 包含满分、零分和非法交卷。重新评分会根据可信规则检查查询和实际试卷。

网页静态数据和打包的题型逻辑对访问者公开。题面与模型工具只接收允许查看的输入。浏览器版适用于公开题目。

## 题组、版本与复判

在 `content/question-sets/<id>.yaml` 编写题组，文件名须与 ID 一致。示例见 [空间推理](../../../content/question-sets/spatial.yaml)。题组只能引用已启用的题号，不允许重复。题目不必加入任何题组也能在工作台中选用。

题目版本按题独立维护。修改题面、材料、答案格式、交互规则或能力约束时递增 `version`。仅调整展示标题、标签和难度时保留原版本。标准答案和误差范围等评分配置具有独立摘要，可以对原作答重新判分。

```sh
npm run bench -- questions lock
npm run bench -- questions regrade results.zip
```

`lock` 将当前已启用题目的版本和内容摘要记入 [question-versions.json](../../../content/question-versions.json)。在准备发布新题或新版时运行，并将更新后的基线纳入版本控制。新题无需预先登记即可试用。检查和构建会拒绝已记录题目的版本倒退或同版本内容变化。旧编号会继续保留。

`regrade` 使用本地对应版本的题目复核结果包，输出逐题报告。复判无需调用模型，不能单凭分数一致就证明模型身份或原始运行条件。
