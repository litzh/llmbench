# @llmbench/experiments

该包管理配置身份、测试计划、执行队列、作答冻结、复判、动态比较与 ZIP 交换。它只认识 Questions 的公共接口，题型和沙箱由宿主提供。浏览器、Node.js 和测试都使用同一个 ESM 入口。

## 运行一个临时批次

下面的示例在 Node.js 24+ 工作区离线执行静态题。已有完整题库的应用可以使用 `@llmbench/catalog` 装配好的 `prepareQueue` 等函数。

```ts
import { createExperiments, createRun, makeProfile, MemoryExperiments } from '@llmbench/experiments'
import { createQuestionRegistry, staticQuestionType } from '@llmbench/questions'
import { presetForTier, type HarnessRunHost } from '@llmbench/harness'
import { createNodeSandbox } from '@llmbench/harness/node'
import { modelConfigSchema } from '@llmbench/model'

const registry = createQuestionRegistry([staticQuestionType])
const { prepareQueue } = createExperiments(registry)
const source = registry.questionSourceSchema.parse({
  id: 'Q9100', title: '加法', version: 1, type: 'static', prompt: 'prompt.md',
  answer: { type: 'integer' }, grading: { type: 'exact' },
})
const q = await registry.materializeQuestion(source, '21 + 21 = ?', { expected: 42 }, async () => {
  throw new Error('此题没有附件')
})
const host: HarnessRunHost = {
  mode: 'demo',
  options: modelConfigSchema.parse({ model: 'offline' }),
  signal: new AbortController().signal,
  sandbox: createNodeSandbox(),
}
const profile = await makeProfile(presetForTier('L0'), host)
const run = await createRun([q], profile, '离线检查')
const store = new MemoryExperiments()
const execute = await prepareQueue({
  run, host, questions: [q], previous: [], writer: store, pauseRequested: () => false,
})
await execute()
console.log(store.library().rows[0].evaluation?.grade?.score) // 1
```

`createExperiments(registry)` 为每个宿主绑定 `preflightJob`、`prepareJob`、`prepareQueue`、`gradeRecord` 和 `inspectResults`。任务与评分始终使用该宿主注册的实现。具有可选程序的题型由注册表显式声明，普通结构化答案中的同名字段按原样保留。

## 存储与恢复

`ExperimentStore` 接受同步和异步实现。队列等待每次写入完成。宿主应在写入失败时抛错，保留最近一次已保存的状态。

| 方法 | 约定 |
| --- | --- |
| `library()` | 返回批次及作答摘要。浏览器和本地工作台还可返回保存的方案和题组 |
| `load(id, withTrace)` | 读取冻结提交、题面和历次评价，默认附轨迹 |
| `saveRun(run)` | 保存批次状态，保持已选题目版本和配置不变 |
| `saveAttempt(record)` | 更新运行中的检查点，作答结束后禁止覆盖 |
| `saveEvaluation(evaluation)` | 按次追加，拒绝重复编号，导入成绩不能替代独立复判 |
| `importResults(accepted)` | 一次性提交经过检查的记录，遇到冲突时整体回退 |

暂停时队列完成当前题再停止。恢复时将同一批次、待执行题目和已有作答摘要传给 `prepareQueue`。重新选择已作答的题目会产生新的编号，并通过 `retryOf` 保留补测关系。

## 跨宿主交换

1. 用 `exportResults(bundle, options)` 导出。默认省略系统提示词、轨迹和可选程序。若排除程序，也会排除可能含有该源码的完整轨迹。
2. `readResults(bytes)` 核对清单、附件、配置身份、题目与冻结摘要。包内评分尚未经本地验证。
3. 调用 `inspectResults(bundle, await store.library(), lookup, sandbox)`。由 `lookup` 返回本地可信题目。检查会区分重复与冲突，保留导入评分，再为可用题目追加独立评价。默认不运行提交的程序。
4. 确认报告后将 `accepted` 传给 `store.importResults`。导入批次只读。如需独立复测可选程序，须先明确选择复测，再调用 `gradeRecord` 并用 `saveEvaluation` 追加结果。
5. 调用 `compareResults(runs, rows, ids, 'mean', catalog.questions)` 按当前内容和评分摘要比较。先按满分归一化，计算同题均分，再对所选题目等权平均。`first` 只使用首次有效成绩。未覆盖全部所选题目的配置没有总分。

运行 `npm run test:experiments` 检查执行、存储和交换行为。
