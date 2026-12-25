# Web Harness v0.1

Web Harness 在浏览器与 Node.js 共享一套任务接口和执行器。浏览器从 `/harness/` 进入工作台。内置五个场景用来检查运行环境，演示脚本包含预设答案。真实模型与离线演示分别记录，比较模型时应排除演示记录。

[第一阶段设计](DESIGN.md) 描述整个阶段的目标。v0.1 实现 A1～A9 的核心流程，上下文只支持完整历史。窗口裁剪、上下文压缩、逐轮文件回放、断点续跑、题库迁移和动态比较留待后续实现。

## 接入一个任务

单题只需实现 [HarnessTask](types.ts)。`createSession` 每次作答都创建独立会话，题目状态保存在会话内。下面的例子可从仓库根目录运行，依赖 Node.js 24 和项目已安装的依赖。

```ts
import { z } from 'zod'
import { presetForTier, runHarnessCase, type HarnessTask } from './packages/engine/harness/index.ts'
import { createNodeSandbox } from './packages/engine/harness/node-sandbox.ts'
import { optionsSchema } from './packages/engine/types.ts'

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
  options: optionsSchema.parse({ model: 'demo' }),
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
- **批量执行**将任务放入 `HarnessScenario.cases`，依次调用 `createHarnessRun` 和 `runHarnessScenario`。真实模型传入相同的 `options` 和 `baseUrl`，仅在执行宿主上传入 `apiKey`。全部目标任务会在第一个模型请求前预检。示例见 [执行器测试](../../../tests/harness-runtime.test.ts) 和 [内置场景](scenarios.ts)。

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
| `submission.mode` | `text` 只接受终答文本，`tool` 只接受 `submit({answer})`，`auto` 接受两者。工具调用附带的文字只作为过程说明 |

## 执行与记录

1. [上下文构建](context.ts) 合并当前题面、试卷、可见工具、反馈策略和完整历史。[协议层](../chat.ts) 支持 OpenAI Chat、Responses、Gemini、Anthropic 的流式与非流式请求。截断、断流、重复 ID 和整批越限不会执行部分动作。
2. [执行器](executor.ts) 按返回顺序处理调用，逐项重新验证阶段与额度。参数错误或批内权限变化返回工具错误。首次有效提交立即冻结答案和环境，剩余动作标为跳过。
3. [预算](budget.ts) 默认每题 180 秒、24 轮、每轮最多 4 次调用、共 64 次非交卷调用、16 次模型触发的脚本。单项调用上限按配置和题目上限的较小值执行。最后一轮或非交卷总额耗尽后只保留合法交卷方式。提交不扣非交卷额度。Token 只累计服务方报告的用量。
4. [答案选择](submission.ts) 仅在单题超时且配置允许时恢复同一阶段和试卷下最后一份有效候选。`recoveredEnvironment` 记录判分依据，工作区保留运行终态。用户中止、请求超时、截断、轮数用尽和格式错误不会触发恢复。评分脚本使用独立的只读输入快照，评分异常单列。
5. [运行记录](records.ts) 分开保存 Harness 指纹、场景版本和模型配置指纹。预设名和题号不计入 Harness 指纹。旧版记录可查看，重新运行需创建新记录。[浏览器存储](../../../site/src/lib/harnessStore.ts) 在同一事务写入摘要和完整记录，写入失败时停止后续请求。导入按记录写入，部分失败时保留已成功写入的记录。

## 验证

```sh
node --test tests/harness*.test.ts
npm run check
npm test
npm run build
npm run test:browser
```

浏览器测试依赖本地 Chromium，可通过 `CHROMIUM_BIN` 指向可用的可执行文件。模型协议测试使用本地模拟响应。
