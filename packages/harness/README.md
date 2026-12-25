# Web Harness v0.5

Web Harness 是可独立对话的 Agent。浏览器与 Node.js 共享同一套上下文构建、工具调度、QuickJS 沙箱接口、计量和轨迹。任务按需提供题面、专属工具、阶段与判分。自由对话无需实现任务接口。

## 独立使用

在仓库根目录用 Node.js 24+ 执行 `npm ci`。工作区通过 ESM 入口直接使用 TypeScript 源码。核心包依赖 Common、Model、Zod、fflate 和 QuickJS，运行时由宿主提供沙箱、模型连接和记录存储。此次拆包保留执行语义版本 `HARNESS_ENGINE_VERSION = 4`。

| 入口 | 用途 |
| --- | --- |
| `@llmbench/harness` | Agent 对话、任务、工具、配置、归档和回放 |
| `@llmbench/harness/node` | `createNodeSandbox()` 使用 Node.js Worker 执行 QuickJS |
| `@llmbench/harness/browser` | `createBrowserSandbox()` 使用浏览器 Worker，交给 Vite 打包 Worker 和 WASM 资源 |
| `@llmbench/harness/testing` | `builtinScenarios` 和 `getScenario` 提供五项离线自测场景及脚本 |

运行时只需用 `modelConfigSchema` 配置模型生成与传输参数。旧版 `optionsSchema` 生成的连接选项仍可传入，对话存档保留旧字段及其默认值。

下面的示例在 Node.js 中按需加载自测场景，执行文件修复并回放工作区。浏览器宿主可从 `@llmbench/harness/browser` 引入 `createBrowserSandbox`，将其返回值传给 `sandbox`。

```ts
import { presetForTier, replayFiles, runHarnessCase } from '@llmbench/harness'
import { createNodeSandbox } from '@llmbench/harness/node'
import { modelConfigSchema } from '@llmbench/model'

const { getScenario } = await import('@llmbench/harness/testing')
const scenario = getScenario('vfs-bugfix')!
const trace = await runHarnessCase(scenario.cases[0], presetForTier(scenario.recommendedTier), {
  mode: 'demo',
  options: modelConfigSchema.parse({ model: 'offline' }),
  sandbox: createNodeSandbox(),
  signal: new AbortController().signal,
})
console.log(trace.grade?.passed, trace.selfTest?.passed)
console.log(replayFiles(trace, trace.turns.length)['src/discount.js'])
```

## 选择运行环境

同一套对话、题库、作答详情、轨迹和成绩比较界面也用于 [Node 本地工作台](../engine/local/README.md)。静态站将记录保存在当前浏览器。本地工作台由服务管理模型凭据、执行和持久化，两边可以用作答 ZIP 交换记录。

## 在浏览器体验

从仓库根目录运行 `npm run dev`，按终端输出的站点地址进入「Harness」。

### 通用答题

1. 点击左侧「题库」，按题号、题型或标签筛选，也可以粘贴一组题号。勾选题目并点击「配置并测试」。保存题组只保存题号，保存方案还会保存本次的模型和工具设置。
2. 选择「离线演示」可以直接运行参考脚本。选择「手动调试」可以自行调用工具和交卷，等待输入时暂停计时。选择「真实模型」会使用当前连接，可能产生费用。含图题需要能识图的模型，连接的实际能力以服务商支持为准。
3. 启动后冻结本批次的题目版本与配置。浏览器逐题执行，每题独立分配预算、文件和记忆。点击「暂停」会在当前题目结束后停止调度，「中止」会取消当前执行。页面重载后可以继续尚未开始的题目。中断的单题须显式补测，刷新不会自动重发请求。
4. 进入批次后点击「查看」，可回看冻结题面、实际试卷、答案和逐轮轨迹。「再做一次」保留之前的作答。「重新评分」使用本地题库复核原答案，追加一条评分记录。复测可选程序时只在独立 QuickJS 中运行。
5. 「成绩与比较」按真实模型、手动调试、离线演示分组。选择题号后，默认只展示覆盖所有选题的配置。先将单次得分除以该题满分，再对同题的多次作答取平均，最后对所选题目等权平均。也可切换为首次计分作答。点击单元格可展开原始记录。

Q0001 和 Q0002 验证普通数值答题，Q0003 和 Q0004 使用 MRBench 图片，Q0005 和 Q0006 使用 BlackBox 的两种规则。黑盒交卷只要求预测答案，可选的 JS 程序独立复测。已有评测项目和历史成绩保持独立。详见[题目编写指南](../engine/questions/README.md)。

### 记录与复判

通用题库使用独立的 IndexedDB 数据库 `llmbench-experiments-v1`。批次、作答、冻结证据、轨迹、评分和共享附件分开存放。浏览器存储按站点来源隔离，更换端口前请先备份。测试结果不会自动上传或写入仓库。

- **整库备份**包含聊天、自测、题库作答、个人题组和测试方案，包括程序、提示词和轨迹。仅用于个人恢复，连接绑定和 API Key 不随包迁移。恢复的批次只读，可以复制配置重新运行。
- **结果 ZIP** 可以从批次、单次作答或成绩列表导出。默认包含题面、答案、参测配置、判分证据与评分记录。可增选提示词、程序源码和完整轨迹。含程序的作答在省略源码时也省略其轨迹。分享前请检查模型输出、个人输入和附件。CSV 只供分析。
- **导入结果**先核对清单、文件摘要、作答身份和题目版本，再用本地评分器复判并展示差异。原评分会保留。导入时不执行外部程序。确认后才写入，冲突记录不会覆盖本地数据。缺少兼容题目版本的记录仅供回看。复判可以验证作答分数，无法据此确认外部模型身份。
- **统计口径**包括正常答错、无效终答和耗尽预算。超时可采用同试卷的有效暂存，未恢复则为零分。请求故障、中断、待复判和未经验证的导入成绩不计入有效覆盖。评分规则变化后，请在同题版本下重新评分，再进行当前版本比较。

在仓库根目录运行 `npm run bench -- questions regrade results.zip` 可独立复判结果包，包括在隔离环境中复测随包提供的可选 JS。该命令输出报告，不修改原包。浏览器静态题库的规则与标准答案是公开材料。

### 自由对话与引擎自测

- **自由对话** 在输入框下方选择模型，复用本地连接预设或手动配置。默认使用 L4，支持文本、图片和 UTF-8 文本附件。回车发送，Shift + 回车换行。模型由浏览器直接请求，可能产生费用。手填密钥只在当前页面内存生效，刷新后须重新填写或选择已有连接预设。
- **设置** 右上角打开「对话设置」。模型、系统提示词、工具、上下文、预算均属于当前对话。修改从下一条消息生效。勾选「设为新对话默认配置」可供之后的新对话使用。配置库另存 Harness 预设，不包含模型连接、提示词或聊天内容。
- **测试项目** 点击「新建对话」右侧的箭头选择项目，或在新对话的设置中挑选。可使用真实模型、手动调试或离线演示。运行后配置冻结，修改时选「再次测试」或「复制配置并新建」。
- **自测场景** 打开设置中的「自测场景」，单独运行或一次跑完全部五项，无需模型连接。每项使用推荐配置和独立环境，不读取或改写当前聊天的记忆、文件或草稿。
- **回看** 点击消息下方的轮次按钮，在检查器中查看当时的请求、工具、预算、记忆和文件。左栏按时间列出历史，可搜索名称和模型、重命名、导出、删除或复制配置。选择两份记录可并排对照，项目按题号匹配，聊天按消息序号匹配。普通对话不能拼卷。

## 在 Node.js 中创建自由对话

[agent.ts](agent.ts) 提供 `createAgentSession` 和 `sendAgentMessage`。每条消息都返回新的会话对象，下一次发送使用返回值。下面的示例可在仓库根目录用 Node.js 24 运行，使用本地模拟响应。

```ts
import { createAgentSession, sendAgentMessage } from '@llmbench/harness'
import { createNodeSandbox } from '@llmbench/harness/node'
import { modelConfigSchema } from '@llmbench/model'

let session = await createAgentSession({ systemPrompt: '请简洁回答。' })
const host = {
  options: modelConfigSchema.parse({ api: 'openai-chat', model: 'demo', stream: false }),
  baseUrl: 'http://127.0.0.1:8080/v1',
  sandbox: createNodeSandbox(),
  signal: new AbortController().signal,
  async send(_url: unknown, init?: RequestInit) {
    const { messages } = JSON.parse(String(init?.body))
    const content = messages.some((m: { role: string }) => m.role === 'assistant')
      ? '历史中已有上一条回复。' : '已收到第一条消息。'
    return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] })
  },
}
for (const text of ['你好', '还记得上条消息吗？']) {
  session = await sendAgentMessage(session, { content: [{ type: 'text', text }] }, host)
  console.log(session.cases.at(-1)?.finalText)
}
```

实际接入时去掉模拟 `send`，通过宿主传入服务地址、密钥和连接选项。`onDelta` 接收流式文本，`onRunUpdate` 在发请求前、工具批次结束和回复完成后保存快照。示例见[会话测试](../../tests/harness-agent.test.ts)和[多轮协议测试](../../tests/harness-chat-protocol.test.ts)。

### 消息与环境的生命周期

- 用户发送一条消息后，Agent 可以多次请求模型、调用工具，收到最终文本就等待下一条消息。每条消息重新计算时间和调用预算，聊天累计用量可在检查器查看。自由对话没有交卷、暂存、题目事实账本或评分。
- `session.chat.messages[i]` 保存用户输入和该次生效的模型选项、系统提示词与 Harness 配置。`session.cases[i]` 保存对应执行过程。记忆和虚拟文件跨消息延续。QuickJS 每次调用仍创建新实例。附件进入模型输入，不会自动写进工作区。
- 已完成的历史可以跨页面刷新、模型及协议切换继续使用。窗口按之前完整的问答和当前消息内的工具批次裁剪。`stateless` 不带入之前的问答，当前回复内保留最近一批完整工具交互。切换到需要结构化参数的协议时，无法转成合法对象的旧工具批次会从请求中整体移除，用户问题、最终回复和原始轨迹保留。
- 中止或刷新不会自动重发模型请求。中断的消息保留已保存的环境与轨迹，不作为完整问答加入后续输入。有状态测试项目不支持从中断点恢复。
- 对话与测试使用独立的 `llmbench-harness-v3` IndexedDB 库，不自动迁移或清空旧库。连接绑定与轨迹分表存储。导出单条 JSON 或整库 ZIP 都不携带连接绑定，导入后续聊需重新选择连接。记录可以包含系统提示词、对话、原始附件和工具返回值，分享前请检查敏感信息。

## 在工作台做一次对照

1. 从新建菜单选择多文件缺陷修复项目，切到离线演示并运行。打开「查看轨迹」，选择工作区文件，对比第 1 轮和修复后的 `src/discount.js`。
2. 点击「再次测试」，在设置中把历史策略改为「最近 N 轮」，填入 2 并应用。再次运行，查看第 4 轮的模型输入，确认只留下第 2、3 轮的交互。
3. 在左栏点击「多选」，选中这两份记录，点击「并排对照」，检查配置、阶段和调用的差异。

## 接入一个任务

单题只需实现 [HarnessTask](types.ts)。`createSession` 每次作答都创建独立会话，题目状态保存在会话内。下面的例子可从仓库根目录运行，依赖 Node.js 24 和项目已安装的依赖。

```ts
import { z } from 'zod'
import { presetForTier, runHarnessCase, type HarnessTask } from '@llmbench/harness'
import { createNodeSandbox } from '@llmbench/harness/node'
import { modelConfigSchema } from '@llmbench/model'

const task: HarnessTask = {
  id: 'sum',
  version: '1',
  title: '两数之和',
  createSession() {
    return {
      input: { content: [{ type: 'text', text: '21 + 21 等于几？只回答一个整数。' }] },
      phase: { id: 'answer' },
      answerSchema: z.int(),
      grade({ submission }) {
        const passed = submission === 42
        return { passed, score: Number(passed), maxScore: 1, summary: '整数比较', checks: [] }
      },
    }
  },
  demoScript: () => [{ reasoning: '检查整数交卷', answer: 42 }],
}

const result = await runHarnessCase(task, presetForTier('L0'), {
  mode: 'demo',
  options: modelConfigSchema.parse({ model: 'demo' }),
  sandbox: createNodeSandbox(),
  signal: new AbortController().signal,
})
console.log(result.termination, result.grade)
```

- **题面**按 `input.content` 的顺序传递 `text`、`json`、`image`。图片携带 MIME 类型和原始 Base64。宿主明确设置 `supportsImages: false` 时，含图任务在发送前失败。未知模型的实际视觉能力由接入端确认。
- **只读附件**使用 `input.assets`，每项包含 `name`、`content`、`model` 和 `javascript`。前者授权模型读取，后者授权脚本从 `ASSETS` 读取。图片不会自动注入脚本。`initialFiles` 属于工作区，开放工作区与 JS 时两者都可读，`assets/` 路径受写保护。
- **题目工具**使用 `tools` 声明名称、描述、Zod 对象参数、可选的 `defaultLimit` 与执行函数。题目必需接口写入 `requirements.tools`，必需辅助能力写入 `requirements.capabilities`。工具参数由同一份规格生成 JSON Schema 并严格校验。使用 `ctx.runJs` 的工具需声明 `usesJs: true`。
- **阶段**可通过 `get phase()` 动态返回。`tools` 限定当前题目工具，`capabilities` 限定可用辅助能力，省略时沿用已有权限。尚未领卷用 `submission: 'none'`，领卷后可用 `paperId` 和 `material` 固定试卷。关闭全部工具时设置 `tools: []`、`capabilities: []` 和 `submission: 'text'`。轮前及处理工具后可在 `advance` 中检查 `finalTurn`、`remaining(name)` 并自动发卷。
- **交卷**通过 `answerSchema` 验证答案。默认文本解析接受 JSON 或代码围栏内的 JSON，字符串规格接收原文去除首尾空白后的结果。题目可覆盖 `parseText`，并用 `validateSubmission` 检查交付文件等条件。只有 `grade` 判定正误。题面、工具规则或评分规则变化时请递增题目 `version`。
- **批量执行**将任务放入 `HarnessScenario.cases`，依次调用 `createHarnessRun` 和 `runHarnessScenario`。真实模型传入相同的 `options` 和 `baseUrl`，仅在执行宿主上传入 `apiKey`。全部目标任务会在第一个模型请求前预检。示例见 [执行器测试](../../tests/harness-runtime.test.ts) 和 [内置场景](scenarios.ts)。

## 配置与工具

[配置模块](config.ts) 提供 `presetForTier`、`inferPreset` 和 `validateHarnessConfig`。L0～L4 是快捷配置，运行时看展开后的权限。L0 默认文本交卷并保留题目接口。L1 增加状态、暂存、自动预算反馈和超时恢复，默认使用 `auto` 交卷。L2 增加 Memory 和 Facts，L3 增加 JS，L4 增加工作区。编辑单一能力不需要启用较低档位的其他模块。

| 配置 | 工具和行为 |
| --- | --- |
| `status` | `harness_status` 查询剩余预算。`hidden` 禁用查询，`onDemand` 要求开启查询，`automatic` 每轮附上预算且允许单独关闭查询 |
| `checkpoint` | `checkpoint({answer})` 按题目格式检查并记录候选，只有开启暂存才允许配置超时恢复 |
| `memory` | `memo_set/get/delete/list` 按键管理 JSON，支持前缀过滤，保留显式 `null` |
| `facts` | 题目工具通过 `recordFact` 声明成功观测，`facts_list` 支持分页和工具过滤，`facts_get` 按 ID 读取 |
| `javascript` | `run_js` 接受 `code` 或工作区 `path`。每次启动新 QuickJS 实例，按权限注入 `memo`、`FACTS`、`ASSETS`、`fs` 和只读初始快照 `FILES` |
| `workspace` | `fs_list/read/write/patch/delete` 管理本题虚拟文件。`fs.read` 可看到本次脚本已写入的内容，脚本失败时记忆和文件一起回滚 |
| `contextControl` | `context_reset()` 清除旧历史和摘要，`context_compact({summary, keepLastTurns?})` 用新摘要替换旧摘要，并保留指定轮数 |
| `submission.mode` | `text` 只接受终答文本，`tool` 只接受 `submit({answer})`，`auto` 接受两者。工具调用附带的文字只作为过程说明 |

## 上下文策略

每轮由[上下文构建器](context/builder.ts)统一生成系统提示、题面、当前阶段材料、记忆与摘要、工具表和历史。历史以完整决策轮为单位，助手的一批调用和对应返回始终一起保留或移出。四种策略都保留题面和当前试卷。

| `context.strategy` | 下一轮可见的历史 |
| --- | --- |
| `full` | 默认保留全部历史，主动清除的内容不会重新出现 |
| `window` | 最近 `keepLastTurns` 轮，默认 4 轮 |
| `stateless` | 仅最近一轮完整交互，便于消费刚返回的工具结果 |
| `budget` | 必须设置正数 `maxInputBytes`，从最早的交互开始移除，至少保留最近一轮 |

其他策略也可设置 `maxInputBytes` 作为硬上限，默认 0 表示不限。按策略选取后仍超限时以 `context_overflow` 结束，记录输入构成，不发送请求。字节预算统计文本、JSON、工具定义和历史交互的 UTF-8 大小。图片数量与原始字节数单列，`requestBytes` 统计包含图片编码和协议包装的请求体。以上数值不估算 Token。

- `context.memoryInjection` 可选 `manual`（按需读取）、`index`（键名及值的字节数）、`pinned`（注入 `pinnedKeys` 中已存在的值）或 `full`（全部值）。L2～L4 新预设默认注入索引，旧配置缺少该字段时沿用按需读取。
- 主动管理默认关闭，可独立开启。每批最多接受一次上下文操作，整批完成后生效。重置保留刚完成的整轮，压缩的 `keepLastTurns` 也包含当前轮，默认 1。摘要默认上限为 4096 字节。记忆与摘要作为用户侧 JSON 注入，重置和压缩都不删除记忆、事实、工作区或运行轨迹。
- 工具输出默认单次上限 8192 字节、每轮合计 24576 字节。依次分配时为后续每项预留 256 字节，超长结果只返回截断标记、原始字节数和预览。

## 驱动与自测

三种驱动共用工具权限、预算、阶段切换与交卷校验。只有 `live` 发出模型请求。手动与离线记录里的协议 JSON 是按当前协议生成的预览。

- **手动调试** 在宿主中设置 `mode: 'manual'`，提供 `async manual(view, signal)`。回调读取本轮 `view.context`、环境快照和剩余预算，返回 `{ text: '42' }` 或 `{ calls: [{ name: 'memo_get', arguments: { key: 'plan' } }] }`。输入等待时间单列在 `manualWaitMs`，不消耗单题时限，等待期间仍可中止。工具执行正常计时。
- **离线演示** 用 `demoScript` 返回步骤。可在 `decide(view)` 里根据之前的观测决定下一批动作，用 `check(view)` 检查执行后的阶段、事实、记忆和文件。执行过的工具会自动检查是否成功。内置五个场景的实现见[自测脚本](scenarios/demos.ts)。
- **判读结果** `grade` 只评价交卷内容，`selfTest` 记录演示过程断言。例如修复后的文件可以通过判分，但如果修复前没有复现缺陷，自测仍会失败。总分保留原始判分，`passedCases` 仅计入判分通过且自测没有失败的题目。

## 执行与记录

1. [协议层](../model/index.ts) 将本轮上下文编码为 OpenAI Chat、Responses、Gemini 或 Anthropic 的流式与非流式请求。截断、断流、重复 ID 和整批越限不会执行部分动作。
2. [执行器](executor.ts) 按返回顺序处理调用，逐项重新验证阶段与额度。参数错误或批内权限变化返回工具错误。首次有效提交立即冻结答案和环境，剩余动作标为跳过。
3. [预算](budget.ts) 默认每题 180 秒、24 轮、每轮最多 4 次调用、共 64 次非交卷调用、16 次模型触发的脚本。单项调用上限按配置和题目上限的较小值执行。最后一轮或非交卷总额耗尽后只保留合法交卷方式。提交不扣非交卷额度。Token 只累计服务方报告的用量。
4. [答案选择](submission.ts) 仅在单题超时且配置允许时恢复同一阶段和试卷下最后一份有效候选。`recoveredEnvironment` 记录判分依据，工作区保留运行终态。用户中止、请求超时、截断、轮数用尽和格式错误不会触发恢复。评分脚本使用独立的只读输入快照，评分异常单列。
5. [运行记录](records.ts) 分开保存 Harness 指纹、场景版本和模型配置指纹。预设名和题号不计入 Harness 指纹。[浏览器存储](../../site/src/lib/harnessStore.ts) 在同一事务写入摘要和完整记录，写入失败时停止后续请求。导入按记录写入，部分失败时保留已成功写入的记录。

## 回放一轮

以一题的运行记录 `c` 和其中一轮 `turn` 为例，以下接口均由 [index.ts](index.ts) 导出。

- **轮初** 有 `turn.context` 时，调用 `resolveContext(c, turn.context)` 还原题面、可见工具、注入的记忆、所选历史和协议请求体。查看 `turn.budgetBefore` 了解本次决策可用的预算。记录按题复用相同素材，不保存鉴权头。协议中的签名和加密推理块会脱敏，不能用回放内容恢复服务端会话。
- **轮末** `replayFiles(c, turn.index)` 按成功工具的执行顺序恢复文件，传 0 查看初始挂载。单项文件变更的 `beforeRef` 和 `afterRef` 可传给 `fileVersion(c, ref)` 查看。结合该轮的记忆、事实数量和 `budgetAfter`，可区分本轮产生的结果与下一轮能看到的内容。
- **快照缺失** 缺少上下文快照时不能还原请求。缺少文件版本时，`replayFiles` 只能返回最终工作区，查看器会提示这一限制。

## 验证

```sh
node --test tests/harness*.test.ts
node --test tests/questions*.test.ts tests/experiments.test.ts
npm run bench -- questions test
npm run check
npm test
npm run build
npm run test:browser
```

浏览器测试依赖本地 Chromium，可通过 `CHROMIUM_BIN` 指向可用的可执行文件。模型协议测试使用本地模拟响应。
