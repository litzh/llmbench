# 架构与迁移记录

[MRBench 结构题组设计与离线原型](mrbench/README.md)涵盖结构定义、选项差异、评分边界和旧题迁移。

[实施方案](v0.5.x.md)列出六个里程碑和最终验收场景。v0.5.1 以 `8c11c96` 的行为为基线，分支起点 `8788a66` 仅增加规划文档。这个里程碑增加检查、样本和测试入口，保持 Harness 执行语义版本 4、Poker 引擎版本 0.1.0 以及已发布的内容身份。

v0.5.2 的三个工作区包已演进为独立的 ModelKit 和 Web Harness，以及平台的 Common 和 Model 兼容层。浏览器和 Node.js 通过公开入口使用同一套协议、工具和运行记录。独立验收脚本及开发命令见[开发与验证](../development/README.md#独立验证-harness)。

| 包 | 公开能力 | 依赖的工作区包 |
| --- | --- | --- |
| [Common](../../packages/common/index.ts) | 标识符、断言、规范化序列化和摘要 | 无 |
| [Model](../../packages/model/README.md) | ModelKit 公开入口和旧版评测配置 | 无 |
| [Web Harness](https://github.com/litzh/web-harness/tree/15dc0115c70e25b1556f72e698d1bc36caa1dc57) | Agent、任务、工具、记忆、虚拟文件、运行记录与回放 | 无，使用外部 ModelKit |

[ModelKit](https://github.com/litzh/modelkit/tree/357555824c2134f6a748f1084bef62c37f6f104f) 是独立的单次生成 SDK，维护协议映射、模型配置与指纹、工具调用表示、SSE 解析、用量、能力检测和 Web 调试工作台。主仓通过 `@llmbench/model` 引用固定版本，并保留既有配置中并发、限速、重试、计价和 Strict / Checkpoint 选项。Harness 继续管理上下文、工具执行、预算和沙箱，LLMBench 负责实验、调度和成绩。调试工具无需访问评测数据。

Web Harness 的独立工作台负责自由对话、运行干预、单步调试、历史分支、场景工坊、批量自测和配置库。平台直接使用 `web-harness` 和 `web-harness/ui`。工作台的调试回调仅在显式传入时启用，评测队列预检拒绝注入调试回调、外部对话历史与扩展请求字段。平台的题库和成绩备份通过附件接入，评测数据模型留在主仓。

Harness 按宿主提供 `/browser` 与 `/node` 沙箱入口，自测场景通过 `/testing` 按需引入。旧版题库和实验类型由 `@llmbench/engine/types` 提供，传统答题的提示、候选答案和计时反馈留在 `@llmbench/engine/checkpoint`。执行语义版本仍为 4。

v0.5.3 由 [Catalog](../../packages/catalog/index.ts) 为三个宿主注册静态题型与 BlackBox 题型，绑定实验调度和复判服务。[Questions](../../packages/questions/README.md) 依照本地可信目录重建版本与评分摘要。[BlackBox](../../domains/blackbox/) 接收 [42 项内置规则](../../packages/catalog/puzzles.ts) 和自定义规则，旧题仍使用原路径调用 `definePuzzle`。实验核心不读取存储设备。三个宿主使用同一套批次、作答和评价写入规则。

[Poker Rogue](https://github.com/litzh/poker) 可独立手动闯关、自动对局和批量模拟。LLMBench 使用 `poker-rogue-engine` 版本 `0.1.0`，锁定[提交 `6b7678c`](https://github.com/litzh/poker/tree/6b7678c734b2508de19bc43e28fe3f11c87fb581)。游戏包提供规则、图鉴、存档、JSON Lines 服务、策略协议、Runner、卡牌组件和回放。LLMBench 选择评测集、校验提交、控制额度、注入隔离执行器、调度批次并管理成绩。正式评测保留原局动作，生成回放时只重跑可信贪心策略。平台核对两侧成绩后才允许收录。[兼容层](../../tools/poker-rogue/engine.mjs)选择服务时依次检查 `--engine`、`ENGINE_ROOT` 和锁定依赖，仍支持旧版源码目录。

[Switch](https://github.com/litzh/switch) 是可独立运行的游戏，当前提供 Run 横版玩法。LLMBench 使用 `switch@0.1.0`，锁定[提交 `a19bb6e`](https://github.com/litzh/switch/tree/a19bb6e0627d3f7b299f7c3c42fac0d1bd2add20)。规则、地图格式、通关证明、AI 策略、Runner、批量模拟、制图、渲染和回放都由 `switch` 包提供。单人和 Arena 共享这一玩法。后续平面迷宫可定义自己的控制和状态，不必实现跳跃。

[Switch 评测域](../../domains/switchrun/README.md)组装任务包、维护官方地图集、配置 Docker 隔离和正式调度。Local 管理会话，Publishing 负责复测、归档和成绩发布。网页通过 `switch/ui` 传入挑战地图、页面链接与难度判定。旧网址、命令、评测编号和 v1 原题面保留兼容，已发布的题库摘要保持不变。

[BlackBox](https://github.com/litzh/blackbox/tree/1434b959ee21eca0b7c463eb1b5ea7ef40a20276) 可独立解谜、运行自动玩家、批量模拟、出题和回放。LLMBench 锁定 `blackbox@0.1.0` 的[提交 `1434b95`](https://github.com/litzh/blackbox/tree/1434b959ee21eca0b7c463eb1b5ea7ef40a20276)。游戏包管理查询与领卷、策略交互、预测评分、程序复测、工坊验证、盲写比对、自测和 UI。[评测接入层](../../domains/blackbox/README.md)注册题型并连接模型协议。Local 注入隔离执行器并管理审核与收录，Publishing 维护正式题库的版本、归档和成绩。旧题沿用原导入路径，题目源码参与版本计算。

[Strudel Ear](https://github.com/litzh/strudel-ear/tree/25bed8b7806e4620ffdbdee53f80fdcaa1a9cec6) 维护 Strudel 表达式解析与音符展开、固定音色、浏览器与无头合成、四维声学评分、Live Coding、出题、挑战、AI Runner 和回放。LLMBench 锁定 `strudel-ear@0.1.0`，保留正式曲目与参考 WAV、曲目组合、隔离与调度、额度持久化、冻结复测和榜单。每个版本的音频和代码可以独立回放。收录仅使用冻结后的最终渲染计分。

[Rotation](https://github.com/litzh/rotation/tree/09a2486f98ae3e21b8ee354a3461e5f8df44e7b9) 维护三维几何、VoxLang、正交投影、可见性裁剪、投影 DSL、渲染、出题、判分、工坊和 Runner。主仓锁定 `rotation@0.1.0` 的[提交 `09a2486`](https://github.com/litzh/rotation/tree/09a2486f98ae3e21b8ee354a3461e5f8df44e7b9)。Publishing 按正式配置生成原版 PNG 和配对投影，或载入 [原创进阶](../../content/benchmarks/mrbench-hard/) 的固定题图，并核验题库与文件摘要。Engine 保留几何兼容入口、Strict 与 Checkpoint 计时、重试和成绩计算。Local 负责按题组发题、收卷和冻结。

[投影对照](../../content/benchmarks/mrbench-projection/README.md)用同一份可见几何生成三种题面。每道题有独立题号，配对标识只用于比较。纯 DSL 模式向模型发送文本，网站复用 `rotation/ui/projection` 预览。切换输入类型不会改写历史题库与答卷。

## 专项评测与发布

开发新专项时，先区分游戏规则与平台的评测规则。游戏包提供模拟、交互和回放。平台在 [Poker](../../domains/poker/README.md) 和 [Strudel Ear](../../domains/strudel-ear/README.md) 中维护正式测试集、成绩校验和汇总。旧的 Engine 导入路径继续转发。旧题库的 `Question`、`Key`、`Bank` 和 `Grade` 类型从 `rotation/types` 复用，通用题库仍使用 Questions 的协议。

| 开发任务 | 维护位置 |
| --- | --- |
| 调整容器隔离与资源限制 | [Sandbox](../../packages/sandbox/README.md) 统一处理 Docker 参数和生命周期。各专项声明挂载、内存、启动程序和通信方式。 |
| 接入正式复测 | 在[复测执行器](../../packages/local/formal-evaluators.ts)中登记执行方法及是否需要正式结果。[复测队列](../../packages/local/evaluation.ts)在运行前后校验冻结提交，计算结果文件摘要并持久化状态。 |
| 收录成绩 | [专项文件处理](../../packages/publishing/run-artifacts.ts)校验并准备临时目录。[发布流程](../../packages/publishing/publish.ts)管理构建锁、登记、归档、站点重建和失败回退。 |
| 修改静态题库 | [评测配置](../../packages/publishing/benchmark-spec.ts)校验评测类型、执行方式和输出格式。[MRBench](../../packages/publishing/mrbench.ts)负责题图生成和缓存校验。[编译器](../../packages/publishing/compile.ts)生成公开目录。 |
| 修改专项界面和工坊 | 控制台的[会话组件](../../apps/console/sessions/)按发题、结果、复测和收录划分。[BlackBox 工坊](../../packages/local/blackbox-forge/)按出题、盲写、自测、审核和收录划分，原入口继续提供相同的接口。 |

## 当前运行路径

| 宿主 | 入口与运行环境 | 数据 |
| --- | --- | --- |
| [独立 Agent 示例](../../apps/harness-demo/README.md) | Vite 和 React 仅装配 [Harness UI](../../packages/harness-ui/README.md) | 默认沿用 IndexedDB，也支持内存会话 |
| 静态网站 | Astro 和 React 通过公开入口调用 Harness 和 Model，浏览器 Worker 执行 QuickJS | 构建产物只读，会话和实验保存在 IndexedDB |
| 本地控制台 | Vite 构建前端，Node.js HTTP 服务执行任务，Node Worker 执行 QuickJS | 工作区使用 SQLite 与文件系统，模型凭据留在服务端 |
| CLI | Node.js 读取内容、编译题库、复判和发布 | 从 `content/` 生成 `apps/site/public/data/`，复判读取作答 ZIP |

题目由编号、版本和内容摘要定位，评分规则单独记录摘要。实验固定题目和 Profile，每次作答有独立的 Attempt。答案、题面和附件在交卷时冻结，同一作答的 Evaluation 按次追加。比较时按选择的题目和配置计算，不改写历史。详见[数据模型](v0.5.x.md#63-实验数据模型)、[会话与交换](../../packages/harness/README.md)及[收录规则](../../packages/local/ADMISSION.md)。

## 依赖方向

Web Harness 依赖 ModelKit，两者都不反向依赖 LLMBench。Questions 通过任务接口使用 Harness，Experiments 可以使用 Questions。Harness UI 只依赖通用能力。宿主注入题目规则、存储和运行环境。Publishing 可供 Local 和应用调用，共享代码不依赖应用入口。Poker、Switch、BlackBox、Rotation 和 Strudel Ear 均在独立仓库维护。

[迁移清单](migration.md)按调用方记录旧依赖。v0.5.2 移除 77 项，v0.5.3 再移除 57 项，v0.5.4 清除剩余 142 项。包之间经声明的公开入口访问。架构检查同时约束静态导入、类型引用、动态导入、重导出、Worker 资源和 `import.meta.resolve`。验证命令见[开发与验证](../development/README.md)。

根清单锁定独立项目的提交。使用方还须在自己的清单中声明依赖，架构检查覆盖这些包的子路径、类型引用和可静态解析的动态导入。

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

## Switch 拆仓验证

独立仓库的 30 项 Node 测试和 3 项浏览器测试通过。用本地压缩包安装到空目录后，命令行可以生成和复验单人、双人回放，并跑完三个赛场的 18 局循环赛。

在没有同级游戏仓库的新目录按锁文件安装，网站、控制台、CLI 和评测包均使用同一个 `switch@0.1.0`。59 项专项测试通过。15 张公开图和 12 张保密图的证明仍可复验，v1 题库摘要保持 `361b680f2dd3` 前缀。Docker 六项目流程单独通过。

主仓 Node 套件 398 项通过，14 项由环境开关控制。控制台专项 22 项通过。静态站整站测试 87 项通过，另 3 项需要正式成绩和回放，使用独立副本中的临时样本补测通过。

## Poker 拆仓验证

在仓库外单独安装 Poker 后，17 项引擎、Runner 与回放测试和 3 项网页交互测试通过。网页可手动挑战、切换自动玩家、导出本局并读取旧版双轨回放。命令行按同一批种子对比策略。

在另一份干净目录执行 `npm ci --ignore-scripts`，安装 LLMBench 锁定的源码归档。两个游戏可以分别启动，Switch 命令只读取 Poker 评测集的静态元数据。宿主使用锁定包中的 Runner 和回放组件，`--engine` 和 `ENGINE_ROOT` 仍能选择其他兼容的引擎服务。三种配置使用同一组种子得到相同成绩。

任务 ZIP 与迁移前逐字节一致，335 条图鉴和离线样例通过校验。内置贪心策略复跑 1,000 局，逐局统计与历史基线一致。独立游戏的随机策略使用单独的随机流。历史随机和贪心基线仍用原 Python 示例核对，两组成绩和 4 份双轨回放均与存档一致。

示例策略跑完正式 1,000 局，完成回放导出、模拟盲评和临时收录。Docker 隔离、匿名回放以及六项目 HTTP 流程通过。主仓 Poker 的 5 项浏览器测试通过。游戏版本仍为 `0.1.0`，协议与评分口径未变。

## v0.5.6 验证记录（拆仓前）

[安装测试](../../tools/test-poker-install.ts)将本地 tarball 离线安装至仓库外的新项目。分发包不含源码或工作区链接。类型声明通过独立消费者检查，模块与命令行服务能在只读访问该临时项目的条件下加载数据并逐步复现 DEMO296。主仓示例策略使用内置引擎、指定外部路径或环境变量得到相同结果。明确传入的路径优先，错误版本在消耗额度前被拒绝。

Node.js 24.22.3 和 npm 11.19.1 下，包内测试 3 项通过。主仓 Poker 套件 43 项通过，Docker 用例另验。编译前与编译后均核对了 335 条图鉴和离线样例。示例策略在 `paired-1000-v1` 跑完 1,000 局，完成匿名回放、模拟盲评和临时目录收录。游戏规则、牌库和 v0.5 固定样本保持原样。

最终架构和类型检查通过，依赖迁移清单为零，站点、控制台、独立 Demo 均可构建。控制台串行复测 22 项全部通过。独立 Harness 在 Node.js 与浏览器的结果一致。Demo 的 3 项测试和站点针对 Agent、Poker 与跨宿主题目的 7 项复测通过。全量 `npm test` 共 433 项，通过 419 项，失败 1 项。按环境跳过的 13 项另行运行，包括 10 项浏览器、2 项 Docker 和 1 项完整千局。各套件有重叠。

SwitchRun Arena 提交校验在 `harbor` 与 Racer 对战的第 174 帧超过 30 ms，单独复测在 `bridges` 第 486 帧超时。Docker 复测使用独立工作副本，允许容器读取其中的 BlackBox Worker 和 QuickJS 依赖。Poker 隔离协议与匿名回放通过。六项目 HTTP 流程完成前五项，在 Arena 的 `bridges` 对战中第 72 帧超时。原始 `8c11c96` 对照组出现过同类超时。该版本未修改内置对手、计时实现或判定阈值。

## v0.5.5 验证记录

网站、控制台、CLI 和[独立 Demo](../../apps/harness-demo/README.md)由 `apps/` 下各自的入口构建。网站和控制台通过 [Workbench UI](../../packages/workbench-ui/) 装配评测页面，使用 [Arena UI](https://github.com/litzh/switch/tree/a19bb6e0627d3f7b299f7c3c42fac0d1bd2add20/src/ui/arena) 共享对战回放。静态站保留 `/llmbench/` 基路径，控制台登录文件与原工作区位置不变。发布编译目录移至 `apps/site/public/data/`。

架构检查无例外，8 项依赖测试通过。TypeScript 和 Astro 检查通过，三个界面均构建成功。独立 Demo 的 3 项 Chromium 测试通过。另在临时目录只复制 4 个通用包及内存宿主所需的运行依赖，不含 Dexie、网站或题库。嵌入式 AgentChat 的 5 个自测场景全部通过。

[共享交互测试](../../tests/agent-workspace.ts)在两个宿主上修改设置，执行手动工具调用，中止后刷新并检查轨迹和配置。控制台 22 项中有 21 项首轮通过。与其他套件同时执行时听音用例等待评分界面超时，原配置单独复测通过。静态站 Playwright 87 项通过，3 项因缺少相应 SwitchRun 正式提交或回放跳过。

## v0.5.4 验证记录

[CLI](../../apps/cli/main.ts) 和[本地服务](../../packages/local/) 通过 [Publishing](../../packages/publishing/) 共用编译、锁、复判和发布流程。[控制台](../../apps/console/startup.ts) 在启动时装配工作区、题库和专项。未生成网站、未配置模型且缺少隔离和渲染环境时，仍可登录、管理题组及恢复工作区。不可执行的专项保留历史记录并提示原因。

架构检查无例外。类型检查、静态站和控制台构建通过。本地测试 43 项通过，5 项按环境跳过。集成测试 46 项通过，3 项需浏览器。控制台浏览器套件 21 项通过，包含工坊、收录、回滚、矩阵、HTML 取证与听音提交。另在无站点目录时验证了 HTML 截图和 Strudel 音频渲染。

## v0.5.3 验证记录

架构检查、TypeScript、Astro 以及站点和控制台构建通过。回归基线 8 项通过。集成测试 44 项通过，3 项需浏览器。题型注册测试还验证了只加载一个题型和自定义类型的宿主，以及未知类型、重复声明和篡改摘要的拒绝行为。

[跨宿主测试](../../apps/site/tests/questions-hosts.spec.ts)在临时目录增加 Q9001，与 Q0005 一同完成手动答题。浏览器使用 IndexedDB，本地使用 SQLite。两个方向的 ZIP 交换、重复导入、复判追加、可选程序独立验证和按题比较均通过。两端程序都通过 64 个检查，按题平均为 75%，首次计分为 50%。已发布的 24 道旧题源码和基线样本未修改。

## v0.5.2 验证记录

沿用 v0.5.1 的 Node.js、Chromium 和离线模型环境。静态站与控制台均构建成功。迁移过程中未修改题目源文件、评分样本、存档格式或游戏时限。

| 检查 | 结果 |
| --- | --- |
| 架构、TypeScript、Astro | 199 项遗留依赖，无新增或过期例外。检查器覆盖 `import.meta.resolve`，5 项测试通过 |
| `test:model` | 61 项通过。覆盖四种协议、流式片段、取消、超时、用量、跨协议历史和调用标识冲突 |
| `test:harness` | 138 项通过。覆盖运行时、沙箱、自测、上下文和回放 |
| `test:harness:standalone` | 只复制三个核心包及其运行依赖。Node.js 与浏览器使用同一脚本，工具对话、QuickJS 读写文件、ZIP 恢复与续聊、自定义任务和五个自测结果一致。浏览器从 `/llmbench/` 加载 Worker 与 WASM |
| `test:baseline`、`test:integration` | 基线 8 项通过，含 48 张 MRBench 图片与数据集身份。集成 37 项通过，3 项浏览器用例由控制台套件执行 |
| `test:console`、`test:browser` | 控制台 21 项通过。静态站 85 项通过，3 项因缺少符合条件的 SwitchRun 正式提交或回放跳过 |

最终的 `npm test` 共 416 项，通过 402 项，失败 2 项，跳过 12 项。9 个浏览器用例由控制台套件另行验证。本轮未启用 2 个 Docker 用例和 Poker 完整千局。各套件有重叠。

- QuickJS 记忆隔离用例与其他检查并行时首次执行返回失败。首轮全量测试通过，停止其他任务后单独复测 3 次均通过，重新运行 Harness 全套 138 项通过。保留原有 800 ms 限制。最终构建的 11 项 Harness 浏览器用例也全部通过。
- SwitchRun Arena 提交冻结用例在 `bridges` 地图上遇到内置对手 Racer 单次决策超过 30 ms。单独复测仍超时，原始基线也曾复现同类失败。未调整判定或时限。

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
