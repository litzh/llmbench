# Web Harness 通用题库

题目源文件在 [content/questions](../../content/questions/)，预设题组在 [content/question-sets](../../content/question-sets/)。题库构建、手动试玩、离线验证和复判均无需模型连接。实际测试及结果管理见 [Harness 工作台](../harness/README.md)。

## 专项题号与成绩

空间题按结构使用全局 Q 号。每道题的唯一来源是 [structure.json](../../content/questions/Q0109/structure.json)。编译时由 Rotation 生成题面、图片、参考答案和分项测试，通用题库采用综合三问。MRBench 全部题目由构建器自动收集。具体操作见[结构题管理](../../docs/architecture/mrbench/README.md)。

早期 MRBench 题目保留原文件和题号，状态设为 retired。归档编号不可被新题复用。入门六题现在包括 Q0001、Q0002、Q0109、Q0113、Q0005、Q0006。黑盒题保持既有编号、候选池、替换规则和查询上限。

本地「题目工坊」支持直接新建或编辑结构题。使用「编辑立体结构」维护标签、难度和相对于目标的操作，再验证并发布。编辑时保留题号，复制时须改动目标形状。也可用 `questions import-structure` 导入工坊文件。归档题默认不出现在列表里，指定旧编号仍可检查历史内容。

执行 `node --test tests/content-banks.test.ts tests/structures.test.ts` 验证两套入口、旧题映射与结构题导入，执行 `npm run bench -- questions check` 验证离线交卷。

## 在宿主注册题型

`@llmbench/questions` 负责验证题目、加载附件、计算摘要并分发任务和评分。使用静态题的宿主可以只注册一种题型。

```ts
import { createQuestionRegistry, staticQuestionType } from '@llmbench/questions'

const registry = createQuestionRegistry([staticQuestionType])
const { questionSourceSchema, materializeQuestion, loadQuestion, createQuestionTask, evaluateQuestion } = registry
```

[主仓装配](../catalog/index.ts)还注册[黑盒题型](../../domains/blackbox/README.md)。CLI、本地工作台和浏览器使用同一份注册表。每份注册表独立，重复的题型编号、未注册的题型和不匹配的校验声明都会被拒绝。

- 读取源文件时先用 `questionSourceSchema.parse` 校验，再调用 `materializeQuestion`，传入题面文本、评分配置、附件读取函数以及可选的沙箱执行器。
- 读取静态站已发布题目时，将可信目录中的题目摘要与文件读取函数交给 `loadQuestion`。加载时重新计算并核对内容和评分摘要。复判外部作答时从本地题库取题，导入包只提供作答和证据。
- 新题型从 `sourceSchema` 扩展源文件格式，按 [QuestionType](catalog.ts) 提供题型标识、评分版本、构建函数、任务和评分方法。构建函数返回题目实体和计算两类摘要所需的材料。仅调整评分口径时单独更新评分版本。可参考[自定义题型测试](../../tests/question-registry.test.ts)。

## 从本地控制台出题

在仓库根目录运行 `npm run bench:serve`，通过终端打印的本机登录入口进入「题目工坊」。通用题目编辑和验证只需 Node.js 24 与项目依赖。不会向模型发送题目或调用真实 API。

1. 选择「新建静态题」「自定义黑盒」或「内置黑盒」。也可从已发布题目创建编辑草稿，或复制成新题。编辑保留原编号，复制会分配新编号。
2. 写题面、设置难度和推荐配置。静态题可上传文本或图片，并为每个附件单独选择投递方式。在「答案与规则」选择答案类型、评分方法，编辑标准答案或黑盒规则。在「源文件」可填写嵌套结构、能力要求和自定义规则的公开样例。
3. 点击「保存草稿」将编辑内容保存在本机工作区。草稿允许存在格式错误，不会被仓库构建读取。切换到其他页面前请先保存。「返回工坊」、预览、试玩和验证会先保存当前修改。
4. 「预览」展示实际任务输入和可见材料。试玩时以 JSON 提交答案。例如整数填 `5`，选项填 `"A"`。黑盒在查询框输入 JSON 数组，例如 `[10]`，数组型输入可填 `[[2,1],[3,4]]`。答案留空可查看查询结果、试卷与参考答案。试玩不写入正式成绩。
5. 在「校验用例」填写正例、反例和格式错误用例。点击「验证并检查变更」运行全部用例和一次离线交卷。编辑已有题目时，查看变更文件、版本下限、题面和评分摘要、可复判作答数量。旧成绩保持原样。
6. 确认「发布到题库」后，服务备份工作区、写入 `content/questions/<题号>/`、更新版本基线并重建静态数据。构建失败会回滚题目和基线。控制台不执行 Git 提交。仓库文件已被其他人修改时请基于最新文件重新创建草稿。

工坊使用下文所示的标准文件名。题目一经发布，静态站的标准答案、附件与黑盒输入输出映射对网站访问者公开。只在本地保存的未发布草稿不进入静态站。

## 通过 CLI 添加一道题

在仓库根目录执行下面的命令。创建命令自动选择下一个题号，生成一套可验证的草稿。

```sh
npm run bench -- questions new --type static --title "正整数求和"
npm run bench -- questions list
```

请使用创建命令返回的题号和目录。以下以 `Q0109` 为例，编辑 `content/questions/Q0109/` 下的四个文件。

**question.yaml** 声明元数据、交卷格式和评分方式。目录名必须与 `id` 一致。题号从 `Q0001` 开始，至少四位，停用后保留原编号。新草稿使用 `status: draft`，进入网页题库时改为 `active`。省略状态表示启用，`retired` 表示停用。

```yaml
id: Q0109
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
npm run bench -- questions inspect Q0109
npm run bench -- questions test Q0109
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
| `voxlang` | 用 `string` 提交完整 VoxLang。允许整体旋转和平移，三维 IoU 为 1 得分，镜像不等价 |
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

图片题可参考 [Q0003](../../content/questions/Q0003/question.yaml)。静态题支持 UTF-8 文本及 PNG、JPEG、WebP 图片，单个附件上限 8 MiB。路径相对于题目目录，必须在 `assets/` 内。脚本和工作区读取图片时获得 Base64 文本。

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

可参考 [Q0005](../../content/questions/Q0005/) 和 [Q0006](../../content/questions/Q0006/)。通过 `implementation` 选择[已注册的规则](../catalog/puzzles.ts)。原有两题沿用 `holes` 和 `histogram`，其余正式题使用 `p03` 至 `p42`。有限输入域的题目也可使用下文的自定义规则，无需修改注册表。结果包不提供可执行的题型实现。

- `exploration.minQueries` 和 `maxQueries` 控制最低和最高查询次数。有效重复查询照常消耗额度。
- `paper.predictions` 和 `paper.verification` 分别指定预测数和程序验证数。领卷关闭查询，`paper.policy` 选择 `assisted` 保留辅助工具，或 `closed` 关闭全部工具并要求文本交卷。
- 答案为 `{"answers":[...]}`，可选 `program` 字段提供定义同步函数 `solve(input)` 的 JavaScript 源码。预测得分和程序复测指标独立。
- 黑盒用例使用 `queries` 固定探索输入，`cases` 包含满分、零分和非法交卷。重新评分会根据可信规则检查查询和实际试卷。

网页静态数据和打包的题型逻辑对访问者公开。题面与模型工具只接收允许查看的输入。浏览器版适用于公开题目。

### 自定义黑盒规则

```sh
npm run bench -- questions new --type custom --title "隐藏规律"
```

生成的 `question.yaml` 仍使用 `type: blackbox`，其中的 `implementation` 改为一个对象。

```yaml
implementation:
  type: custom
  description: 输入 0 至 999 的整数。
  input: { type: integer, min: 0, max: 999 }
  output: integer
  examples:
    - { input: 0, output: 0 }
    - { input: 9, output: 2 }
  seed: 123
  solve: |
    function solve(input) {
      return input % 7
    }
```

- 输入支持整数或整数数组，范围含上下界。数组需额外指定长度范围，例如 `{type: list, min: 0, max: 9, minLength: 1, maxLength: 3}`。数组长度限 1 到 16，所有合法输入合计最多 8192 种。
- 输出支持 `integer`、`boolean`、`list`（1 到 24 个整数）和 `string`（1 到 128 个字符）。整数须在 JavaScript 安全范围内。
- 同步函数 `solve(input)` 应只依赖输入。预览和构建会在相互独立的 QuickJS Worker 中按正序、倒序分别计算全域，检查两次输出一致及公开样例正确。每次上限 3 秒，内存 32 MiB，输出 512 KiB。作者脚本没有模型凭据、文件、网络、记忆或题目工具访问权。静态题库仅使用编译结果，仓库中的题目源文件仍含作者脚本。
- `seed` 是 32 位无符号整数。系统先排除公开样例，再按种子打乱候选，依次分配预测输入、程序复测输入和备用输入。余下输入数量至少等于预测数、复测数和最大查询次数之和。领卷时已查询的输入会用备用输入替换，复判会重放查询与发卷。
- 变更种子、输入范围、示例或函数结果后，请用手动试玩更新 `fixtures.yaml`，重新核对所有预期分数。已发布题目需同时检查版本号。

## 题组、版本与复判

在 `content/question-sets/<id>.yaml` 编写题组，文件名须与 ID 一致。示例见 [空间推理](../../content/question-sets/spatial.yaml)。题组只能引用已启用的题号，不允许重复。题目不必加入任何题组也能在工作台中选用。

题目版本按题独立维护。修改题面、材料、答案格式、交互规则或能力约束时递增 `version`。仅调整展示标题、标签和难度时保留原版本。标准答案和误差范围等评分配置具有独立摘要，可以对原作答重新判分。

```sh
npm run bench -- questions lock
npm run bench -- questions regrade results.zip
```

`lock` 将当前已启用题目的版本和内容摘要记入 [question-versions.json](../../content/question-versions.json)。在准备发布新题或新版时运行，并将更新后的基线纳入版本控制。新题无需预先登记即可试用。检查和构建会拒绝已记录题目的版本倒退或同版本内容变化。旧编号会继续保留。

`regrade` 使用本地对应版本的题目复核结果包，输出逐题报告。复判无需调用模型，不能单凭分数一致就证明模型身份或原始运行条件。
