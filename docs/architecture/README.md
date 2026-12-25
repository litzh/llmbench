# 架构与迁移记录

[实施方案](v0.5.x.md)列出六个里程碑和最终验收场景。v0.5.1 以 `8c11c96` 的行为为基线，分支起点 `8788a66` 仅增加规划文档。这个里程碑增加检查、样本和测试入口，保持 Harness 执行语义版本 4、Poker 引擎版本 0.1.0 以及已发布的内容身份。

## 当前运行路径

| 宿主 | 入口与运行环境 | 数据 |
| --- | --- | --- |
| 静态网站 | Astro 和 React 调用 Engine，浏览器 Worker 执行 QuickJS | 构建产物只读，会话和实验保存在 IndexedDB |
| 本地控制台 | Vite 构建前端，Node.js HTTP 服务执行任务，Node Worker 执行 QuickJS | 工作区使用 SQLite 与文件系统，模型凭据留在服务端 |
| CLI | Node.js 读取内容、编译题库、复判和发布 | 从 `content/` 生成 `site/public/data/`，复判读取作答 ZIP |

题目由编号、版本和内容摘要定位，评分规则单独记录摘要。实验固定题目和 Profile，每次作答有独立的 Attempt。答案、题面和附件在交卷时冻结，同一作答的 Evaluation 按次追加。比较时按选择的题目和配置计算，不改写历史。详见[数据模型](v0.5.x.md#63-实验数据模型)、[会话与交换](../../packages/engine/harness/README.md)及[收录规则](../../packages/engine/local/ADMISSION.md)。

## 依赖方向

通用能力按 Common、Model、Harness 的顺序组合。Questions 通过任务接口使用 Harness，Experiments 可以使用 Questions。Harness UI 只依赖通用能力。宿主注入题目规则、存储和运行环境。Publishing 可供 Local 和应用调用，共享代码不依赖应用入口。Poker 引擎保持独立。

[迁移清单](migration.md)按调用方记录旧依赖。Engine 仍向 CLI 引用 21 次，Local 占 19 次，SwitchRun 占 2 次。另有站点对 CLI 的类型引用、Local 指向站点目录的资源路径，以及 CLI、Generator、Engine 和站点间的包级循环。拆分时先提供公共入口，再改调用方、删除旧转发和对应例外。每次变动都运行[开发验证](../development/README.md)。

## 回归样本

[样本目录](../../tests/fixtures/v0.5/)使用固定输入、手动模式或模拟模型。ZIP 来自 v0.5 的实际导出。测试直接读取这些存档，保留原有清单、摘要及关联 ID。新运行仅比较稳定字段，收录时的随机 ID、时间和相关摘要与当次记录交叉核对。

| 样本 | 复核内容 |
| --- | --- |
| `config-questions.json` | 四种协议的配置指纹与 Profile、L4 配置、六题双摘要、旧版 24 题版本、同一查询历史下两种 BlackBox 规则的试卷与评分 |
| `sessions-agent.zip` | 文件改动回放、记忆与续聊上下文 |
| `sessions-results.zip` | 从 Q0001 暂停到 Q0003 续跑、冻结题面与图片、ZIP 重复导入、复判追加和再次导出 |
| `publishing.json` | 模拟收录 Q0001 后公开的配置、目录、题目和模型成绩分片 |
| `domains.json` | Poker 固定种子 DEMO296 的 11 步动作、观察、得分和结局，MRBench diagnostic-v1 的生成配置、48 张图片与数据集身份 |

依赖锁文件或生成器源码变化可能使缓存失效。以重新生成后的数据和图片摘要判断身份是否改变。若发现差异，先检查迁移和兼容逻辑，保留旧样本和旧评分。确需更改业务语义时单独评估版本影响。

## v0.5.1 验证记录

环境为 Linux x86_64、Node.js 24.22.3、npm 11.19.1、系统 Chromium 156，站点基路径为 `/llmbench/`。模型请求使用模拟响应。检查基于上述 v0.5 实现和本次新增的测试。

| 检查 | 结果 |
| --- | --- |
| 架构、TypeScript、Astro | 已登记 276 项迁移记录，无新增或失效例外。架构检查器的 5 项测试通过 |
| `test:baseline` 和 `test:integration` | 基线 8 项通过。集成测试 37 项通过，3 项浏览器用例由控制台套件执行 |
| 控制台 | Vite 构建成功，串行独立运行 21 项通过。并行运行其他重负载测试时听音提交曾失败 |
| 静态站 | 构建生成 12 页。Playwright 85 项通过，3 项因缺少符合条件的 SwitchRun 正式提交或回放跳过。另单独复验 Harness 的 Worker 和 WASM 资源路径 |

Docker 29.9.2 使用 `node:24-slim` 和非 root 容器用户。Poker 隔离与回放测试通过。六项目 HTTP 测试完成制图、Poker、BlackBox、MRBench 和 SwitchRun 单人流程，在 Arena 超时。本机检出文件默认仅所有者可读，测试期间临时允许容器用户读取 BlackBox Worker 和 QuickJS 依赖，结束后已还原。

`npm test` 共 405 项，通过 391 项，失败 2 项，跳过 12 项。条件跳过包括 9 项浏览器、2 项 Docker 和 1 项 Poker 完整千局。浏览器和 Docker 分开验证，未启用 `LLMBENCH_POKER_FULL`。各套件有重叠，不能直接相加。

SwitchRun Arena 在本机曾出现内置对手单次决策超过 30 ms 的失败，涉及会话对战和提交冻结测试。在原始 `8c11c96` 独立副本上也复现了提交冻结用例的超时，出错帧与对手可能变化。保留原有 CPU 时限和失败判定，未改动游戏代码。后续迁移需在同一运行环境中区分运行时波动和可重复的语义变化。
