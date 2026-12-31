# 本地工作台 v0.5

## 启动与登录

使用 Node.js 24，在仓库根目录执行以下命令。首次安装后可以省略第一行。

```sh
npm ci --ignore-scripts
npm run bench:serve
```

打开终端打印的本机登录文件，默认是 `runs/bench/console.html`。也可访问 [本地工作台](http://127.0.0.1:6101/) 并选择同目录的 `admin.key`。登录文件含管理凭据，应和密钥一起保管。不要将这两个文件、工作区或控制台地址交给参测者。旧项目的外部 Agent 仍使用「专项评测」生成的独立任务链接。

`bench:serve` 只构建控制台并启动 Node，不要求生成静态网站。若需 MRBench 专项，先运行 `npm run data` 准备数据。只调试后端时可直接运行 `node apps/console/server-main.ts`，改动界面后先运行 `npm run build:console`。用 `--port 6105` 启动另一个工作区，数据目录为 `runs/bench-6105/`。

通用工作台使用 Node Worker 内的 QuickJS，无需 Docker。专项评测会检测 Docker 和 `node:24-slim` 镜像，缺失时停用相应项目。HTML 截图和 Strudel 渲染需要 Chrome 或 Playwright Chromium，也可用 `CHROMIUM_BIN` 指定路径。只有明确指定 `--local` 才会以受信任模式在宿主机运行专项提交，该模式的数据目录额外带 `-local` 后缀，仅适用于自己的可信样例。

## 跑一次完整流程

1. **离线体验**。在「题库」通过「载入题组」选择「入门六题」，点「配置并测试」并选择「离线演示」。也可以选择「手动调试」，逐轮输入调用或答案。「对话设置」里的自测场景用于单独验证引擎。上述操作均无需模型。
2. **自由对话**。在「模型连接」保存服务商和模型，回到新对话，在「选择模型」里选用。对话可独立设置工具、预算、上下文和提示词。「配置库」保存可复用的工具配置。API Key 由 Node 从内存或明确授权的环境变量读取。
3. **批量测试**。在题库勾选多个题号后点「矩阵测试」，也可从「测试任务」新建实验。每次重复都创建独立批次。预检、额度、退避、补测和中断处理见[矩阵测试](MATRIX.md)。
4. **回看与交换**。「成绩与比较」按所选题号动态计算，支持首次成绩与多次平均。可以导出 CSV 或兼容 v0.4 的 ZIP。导入先检查内容和重复项，确认后写入只读批次。导入时只按当前题库复判答案，跳过可选提交程序。需要复测时在详情里主动选择重新评分。导入不会自动关联本机连接。
5. **维护题库**。「题目工坊」可编辑普通题、内置黑盒或自定义规则，支持上传材料、预览实际输入、手动试玩、运行用例和查看版本影响。先保存草稿。只有验证后确认发布才会写入项目题库并重建数据。自定义规则只在隔离环境编译，静态站会公开编译后的映射，适合公开练习。详见[题目编写指南](../questions/README.md)。
6. **收录成绩**。在「成绩收录」选择作答，核对模型映射与来源，检查公开字段，再确认写入。手动和演示成绩不可收录。收录会创建版本化的源数据和静态索引，操作不包含 Git 提交或推送。详见[成绩收录](ADMISSION.md)。

## 持久化与恢复

服务只监听回环地址。管理接口位于 `/admin/workspace/`，使用与原控制台相同的同源检查和管理凭据。页面通过带认证的事件流获取状态变化和当前对话文本，断开后会重连。关闭标签页不会撤销已提交的任务。手动调试会继续等待输入，重新打开对应批次即可继续。要停止任务，请在界面主动中止。

- 默认数据目录为 `runs/bench/`。旧项目仍存放在 `sessions/`。通用记录保存在 `workspace/workspace.sqlite`，大型内容和轨迹以 SHA-256 摘要存放在 `workspace/blobs/`。
- 服务重启会将未完成的作答标为中断。默认暂停排队任务，已发出的请求不会自动重发。任务设置中可以单独开启重启后继续排队。已交卷但未评分的记录可在详情里重新评分，无需重新请求模型。
- 「系统与数据」提供手动备份和可选每日备份。每日备份按 UTC 日期检查，服务启动后每小时检查一次。题目发布和成绩收录前也会创建快照。快照保存在 `workspace/backups/`，保留最近 10 份。每份包含 SQLite 副本及指向不可变内容的硬链接，需使用支持硬链接的本地文件系统。请将重要快照另行复制到独立存储。
- 快照包括草稿、配置、完整对话和作答，可能含私人内容。模型连接只保存凭据引用。快照范围不含管理密钥、专项会话和项目文件，项目题库和正式成绩通过 Git 单独维护。

恢复整份快照时先停止服务。将当前 `workspace` 改名留存，在原位置新建 `workspace`，将目标快照的 `workspace.sqlite` 和 `blobs/` 完整复制进去。不要混用旧的 WAL 文件。重新启动同端口、同模式的服务，检查记录后按需补充临时密钥。请勿同时运行多个进程访问同一个工作区。

## 专项评测快速开始

涉及代码提交的专项评测需要额外准备 Docker。Poker 正式复测由游戏包按实际动作生成回放。HTML 截图和 Strudel 渲染可用本机 Chrome 或运行 `npx playwright install chromium` 安装浏览器。macOS 可以先启动 Colima。以下命令在仓库根目录执行。

```sh
npm ci --ignore-scripts
docker pull node:24-slim
npm run bench:serve
```

再次启动只需最后一行。控制台只监听本机。打开 `runs/bench/console.html` 可直接登录，也可访问 [127.0.0.1:6101](http://127.0.0.1:6101/) 并选择 `runs/bench/admin.key`。点击「专项评测」，为每位参测者新建一个会话，按项目选择题组或单题，填写模型与工具版本。把「复制发题提示词」的内容发给 AI。AI 用 curl 读任务，自己下载所需材料和示例、检查、测试并选定最终版本。

参测工具需要能访问评测方的本机回环地址。另一个容器或远程机器上的 127.0.0.1 指向它自己。为参测工具分配独立空目录，隔离仓库、管理凭据和其他会话，盲测时也应限制外网。不要共享管理页面、快捷登录文件或整个 `runs/`。专属链接包含有效凭据，避免贴入公开日志。会话关闭后链接立即失效，归档和历史仍可由组织者读取。

## 项目与交付

| 项目 | 给 AI 的材料与接口 | 冻结和后续处理 |
| --- | --- | --- |
| Switch · Run 单人求解 | `/maps`、`/rules`、`/api`、`/types`、`/example`。上传 `solver.ts`，可用 `?map=practice-1` 指定一图 | 先跑满 15 张公开图。冻结后可在控制台一键运行 27 图正式复测、盲评与收录 |
| Switch · Run 地图设计 | `/kit` 含模拟器和三个内置求解器，`/guide` 为 SDK 说明。上传单图或批量 JSON，也可用单图 ZIP 加 `?id=my-level` | 核对作者证明、同批与公开图重复布局，校准难度。导出包的 `files/submission/` 可用于验收，保密库查重和入库需组织者决定 |
| Arena 双人对战 | `/sdk`、`/rules`、`/maps`、`/opponents`、`/replays/:id`。上传 `agent.ts` | 三图、三对手、换边，共 18 场。冻结要求完整默认种子赛程 |
| Poker Rogue | `/kit`、`/guide`、`/rules`、`/catalog`。ZIP 根目录有 `agent.json` 和离线可运行的完整项目 | 每个会话开发额度 1,000 局。冻结后可在控制台一键跑 1,000 局正式对照、盲评与收录 |
| HTML 交互作品 | `/prompt`、`/images`、`/images/:file`。上传单文件 `artifact.html`（≤ 3 MiB），也支持在控制台直接上传冻结 | 冻结后可一键采集无头浏览器截图与报错，发起盲评裁判并收录到站点 |
| BlackBox | `/questions`、`/query`、`/paper`、`/example`。提交每题的四个预测、规则和 JS 函数 | 领卷后关闭该题查询，整组只判一次。额外 64 个隐藏输入验证程序 |
| BlackBox 工坊 · AI 出题 | `/guide`、`/catalog`、`/example`。提交 1～12 题的 `puzzles.json`（含自然语言 `rule` 与纯 JS `validate/generate/solve`） | 冻结后依次完成人工初审、盲写复现、新上下文自测，再由组织者审核源码并确认收录 |
| 听音复现 · Strudel Ear | `/sounds`、`/sounds/:id.wav`、`/tracks`、`/tracks/:id/audio`、`/check`、`/render`。以 `patterns.json` 提交每首曲目的 Strudel 代码 | 检查通过后冻结，组织者点击「开始评分」，完成后可收录及下载正式音频 |
| MRBench 投影对照 | 通过 `/kit` 或 `/questions` 下载坐标题、线稿或二者结合的同题版本。纯 DSL 不附图 | 选择单题或一个题组，一次性交卷。按题面分别记录成绩 |
| MRBench | `/kit` 包含所选图片、题目与空白答卷，也可经 `/questions` 逐张获取图片 | 只接收答案 JSON，整组一次性交卷，使用原判分器。支持精选、心理旋转专项、Quick PNG 或单题 |
| LLM-as-Judge 盲评 | `/rubric`、`/evidence`、`/files/:file`。提交结构化 `verdict.json` | 下载 `/evidence.zip`，按固定维度打分并冻结。组织者检查匿名性后发题，在原会话选择裁判并收录 |

BlackBox 和 MRBench 的 Agent 测试允许 AI 操作外部工具，单独记录，不并入原有在线 API 实验。两者的 `/check` 只验格式，`/test` 会锁定答卷。

### 听音复现

1. 创建单曲、组合或全套会话。示范曲不计分。组合按曲库顺序归一化，同一批曲目共用一个榜单。
2. 下载目标音频及 1.5 秒干声。每次成功调用 `POST /render` 消耗对应曲目一次额度。`/check` 支持单曲或整份提交，`/test` 要求包含全部选定曲目。两者只做校验与模式展开，不提供渲染音频或评分。
3. 对检查通过的版本调用 `/submit`。组织者点击「开始评分」后，系统核对冻结摘要，在无头 Chromium 中合成并计算四维得分。收录和导出时再次核对评分文件与渲染音频的摘要。
4. 归档根目录保留 `patterns.json`、冻结元数据 `submission.json` 和检查报告 `results.json`。评分完成后增加 `formal/scores.json` 和 `formal/audio/*.wav`。新会话的正式曲还会归档每次成功试听的代码和 WAV，收录后可以逐版回放。请勿在代码或注释中写入敏感信息。只含最终音频的旧版归档仍然可用。可在控制台收录，也可将归档解压后用以下命令导入可信结果。音频目录默认与评分文件同级，可用 `--replays` 指定其他目录。

```sh
npm run bench -- publish strudel-ear --model MODEL_ID --results /path/to/formal/scores.json
```

本机需安装 Chrome 或 Playwright Chromium，可用 `CHROMIUM_BIN` 指定路径。提交只支持音乐表达式，模式展开使用限时工作线程。控制台为线程设置独立的 V8 堆上限。渲染页面只加载本地打包的脚本，禁用外部请求。

### BlackBox 工坊收录

初审通过后，盲写复现必须所有用例一致且已冻结，才能发起新上下文自测。修改标题、规律、题面或实现后须重新审核和验证。只调整额度、难度和标签可沿用验证结果。

**自测与重测。** 回到出题会话，点击「刷新状态」和「选择自测与导出题目」。在第 4 步勾选题目或全选，点击「创建新上下文自测会话」，将新提示词交给没有看过题解、旧答卷和历史成绩的 Agent。管理接口 `POST /admin/sessions/:id/forge/selftest` 支持传入 `{"slugs":["mirror-steps"]}`。每次创建独立会话，查询记录和试卷从头开始。展开「自测历史」可查看各轮成绩和采用范围。

- **主动验证。** 公开样例用于提出假设。用反例、边界和复杂组合检验自己的实现。每题最多查询 60 次，领卷前至少查询 3 个互不相同、未在公开样例中出现的合法输入。每次成功查询消耗一次额度。重复和公开样例不计入最低要求，剩余额度仅够补齐最低要求时只能查询新输入。查询次数不影响得分。
- **查询统计。** `POST /query` 发送 `id` 和 `input` 记为探索。另附 `prediction` 记为验证，响应中的 `matched` 表示预测是否正确，`fresh` 表示是否为新输入。`/status`、`/questions` 和查询响应的 `stats` 分别记录有效新输入数、探索次数、验证次数和预测命中次数。
- **判卷与冻结。** `/paper` 永久关闭该题查询，正式卷和隐藏复测都排除已查询输入。`/check` 仅检查格式。全部领卷且格式正确后，`/test` 一次性锁定整份答卷。即使有题未解出，也可用 `/submit` 冻结并保留真实成绩。每题按冻结时间选用与当前题面和盲写版本匹配的最新成绩，未冻结的重测不影响之前的冻结结果。
- **校准额度。** 解出后按总查询次数乘以 1.5 向上取整，将建议值限制在 10～20 次。确认后点击该题的「采用建议额度」才会改变额度，也可在审题区手动编辑。未解出时保留当前额度并提示人工复核。旧版自测成绩保留，重新自测后才提供新建议。

**导出待审源码。** 勾选已通过初审且当前版本盲写一致并冻结的题，核对出题模型和日期，点击「导出题目 TS」。ZIP 根目录每题一个文件，包含样例、试题、隐藏输入、备用输入和实现。管理接口为 `POST /admin/sessions/:id/forge/export`，请求体示例为 `{"slugs":["mirror-steps"],"model":"gemini-2.5-pro","date":"2026-12-24"}`。模型默认沿用出题会话，日期默认取出题提交的 UTC 日期。

- 自测冻结前，源码标记「待自测」，省略 `author.selfTest`，使用原定或人工调整的额度。
- 自测冻结后，重新导出会附上是否解出、查询次数和代码复测通过数。导出和收录均使用当前额度，未确认的建议不生效。相同选题和出题信息生成的文件内容与收录预览一致。
- 导出按题库最大编号顺延，不预留题号、不执行题目代码、不改变收录状态。请在题库目录外解压并审核完整源码。若要继续用工坊正式收录，请让工坊在第 5 步写入文件。

**手动添加。** 确认源码可信且编号和短名仍可用后，将审核过的 `.ts` 文件放到 [puzzles](../../content/benchmarks/blackbox/puzzles/) 第一层，运行 `npm run blackbox:check` 和 `npm run check`。手动放入文件不会回填工坊收录记录。为避免覆盖，工坊会拒绝再次导出或收录同名题目。

**在控制台逐题审核完整源码。** 工坊在 QuickJS 中校验候选题。收录后，规则文件会在本机 Node.js、构建流程及访客浏览器中直接执行，拥有相应环境的权限。仅在确认代码可信后勾选并收录。管理接口先用 `POST /admin/sessions/:id/forge/preview` 获取待收录文件，随后向同路径下的 `/forge/admit` 传入相同选项及 `reviewedSources`，逐题将 slug 映射到已审核的 `sourceSha256`。文件内容变更后必须重新审核。收录会重建数据，静态站点发布前仍需重新构建页面。

### 从冻结到收录

在已冻结的会话填写参评模型、工具、推理档位和用量并保存。Switch · Run 单人和 Poker 需要先完成正式复测。HTML 的运行态取证可选，控制台会标明已完成、已跳过或失败。

1. 选择「创建盲评任务」前填写裁判模型，可同时记录工具和推理档位。下载证据包，人工核对代码中的署名、作品截图和日志。自动替换已知标识无法保证截图和自由文本完全匿名。
2. 复制裁判发题提示词，交给另一位可以访问本机服务的 AI。裁判在独立空目录通过 `GET /evidence.zip` 一次下载 `rubric.md`、`manifest.json` 和证据，无需管理密钥或仓库。也可以逐项获取。Switch · Run 仅提供脱敏分数和公开图回放。
3. 裁判按[评分细则](../publishing/rubrics.ts)提交 `verdict.json`，必须有 `summary`、`review`、`scores`、`flags`。各项采用 0 到 100 整数，未发现风险时填空数组。Poker 还须提供 `strategy`。裁判分项独立展示，不参与客观排名。
4. 返回参测会话选择裁判。可在收录前微调评语，公开元数据会标明经人工修订，原始裁决保留在裁判会话。选择「不关联裁判元数据」后可自行撰写评语。切换参评身份、复测批次或评分版本后需重新发起盲评。
5. 点击「确认收录并重建数据」。校验失败会恢复原成绩、模型注册和本次新增的求解器归档。使用同一实验 ID 覆盖时，已归档的求解器必须与原源码相同。站点更新只影响本地文件，公开部署仍通过 Git 完成。

### 组织者手工复测

日常复测可在控制台完成。下列命令用于需要手动检查的情况。

会话目录为 `runs/bench/sessions/<会话编号>/`。冻结后原始文件、结果和提交信息位于 `final/`，历史版本和测试附件位于 `tests/`。导出归档包含提交原文、结果、摘要、附件或回放。归档不含控制台密钥和会话元数据中的凭据。提交文件由参测者编写，对外分享前仍要检查文件内容。

使用 Switch · Run v1 快照复测冻结程序时，在仓库根目录把下列 SESSION 换成实际的会话目录名。Colima 需要能挂载创建临时文件的目录。使用新批次目录以保留旧结果。

```sh
SESSION=替换为会话编号
TMPDIR="$PWD/runs" npm run switchrun:match -- --docker \
  --root archive/switchrun/private/v1 --maps all \
  --solver "runs/bench/sessions/$SESSION/final/solver.ts" --name challenger \
  --out "runs/switchrun/round-$SESSION"
```

制图验收见[Switch · Run 评测操作](../../domains/switchrun/README.md)，自动玩家正式评测见[Poker Rogue 操作指南](../../tools/poker-rogue/README.md)。这两项都不会因为会话提交而自动修改题库或公开成绩。

## 通用协议

专属任务入口为 `http://127.0.0.1:6101/s/<凭据>/task`。以移除末尾 `/task` 的 URL 为 BASE。也支持直接访问根路径接口并使用 `Authorization: Bearer <凭据>`。以下操作只针对当前会话。

- `GET /task` 返回按项目生成的任务和可执行示例。用 `GET /status` 查询状态、测试范围或剩余额度。
- `POST /check` 和 `POST /test` 直接发送原始文件。前者只做项目对应的接口或格式检查。后者成功排队返回 HTTP 202 和 testId。
- `GET /results/:testId` 查询进度和结果。只有状态为 completed 且 eligible 为 true 的测试可提交。一次只运行一批，同一会话忙碌时拒绝并发写入。失败信息在 error 字段中。服务重启时未完成任务记为中断。
- `GET /results` 列出历史。用 `/results/:testId/source` 获取原文，`/results/:testId/files/<文件名>` 获取结果中列出的附件。
- `POST /submit` 发送 `{"testId":"已完成的测试编号"}`，服务核对 SHA-256 后冻结所选版本。用 `GET /submission` 验证冻结记录。每会话只提交一次，之后只读。
- 控制台可查看历史和导出冻结结果。关闭会话会中断现有批次并撤销参测者权限，不能撤销已完成的提交。

## 隔离与验证

默认模式下，运行专项代码需要本机已有 `node:24-slim`。服务、可信裁判、数据判分和网页运行在宿主机。Switch · Run 求解、制图校准、Arena 策略、Poker 玩家和 BlackBox 的 QuickJS 评分任务使用独立禁网、非 root、只读 Docker 容器，限制 CPU、内存和进程数。Docker 失败时不会自动改为在本机执行。MRBench 无需执行用户代码。Poker 默认使用 Node.js，其他语言可在启动时设置 `POKER_AGENT_IMAGE` 指向本地镜像，需要包含 Node 24 及相应语言的运行时。策略须离线运行，容器内仅有临时可写空间。

`npm run bench:serve -- --port 6102` 会使用独立的 `runs/bench-6102/`。仅测试可信示例时可显式使用 `--local`，存档目录追加 `-local`，Poker 只接受未经改动的示例 ZIP。

控制台管理接口额外提供：
- `GET/POST /admin/models`：列出或注册模型到 `content/models/`
- `GET/POST /admin/benchmarks`：列出评测或创建评测脚手架
- `POST /admin/sessions/:id/upload[?freeze=1]`：直接上传提交文件（如 HTML 作品）并可选立即冻结
- `POST /admin/sessions/:id/evaluate`：触发 Switch · Run 27 图正式复测、Poker Rogue 1,000 局正式对照、Strudel 听音复现评分或 HTML 运行态截图取证
- `POST /admin/sessions/:id/judge`：基于脱敏证据包创建 LLM-as-Judge 盲评会话
- `GET /admin/sessions/:id/evidence.zip` 下载指定裁判的匿名证据包。
- `POST /admin/sessions/:id/publish` 收录并重建站点数据。指定 `judgeSessionId` 关联本次已冻结的裁判，传 `null` 或省略则不关联。

常规验证使用 `npm run check`、`npm test`、`npm run build` 和 `npm run test:browser`。准备镜像并生成题库后可执行以下测试，验证本地项目、正式对局与浏览器控制台，结束时清理临时会话。

```sh
npm run build:console
LLMBENCH_DOCKER=1 LLMBENCH_BROWSER=1 npm test
```

要验证 Poker 的完整流程，可在上面的测试命令中再设置 `LLMBENCH_POKER_FULL=1`。该用例只运行内置可信示例，在临时目录进行 1,000 局正式对照、导出精选回放，并以模拟裁决检查盲评、收录和站点数据。Docker 隔离由独立用例验证。
