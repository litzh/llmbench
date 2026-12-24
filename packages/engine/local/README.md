# LLMBench 本地评测

## 快速开始

组织者首次使用需 Node.js 24、npm 和 Docker。Poker 回放需要 uv 和 Python 3.10+。HTML 截图可用本机 Chrome 或运行 `npx playwright install chromium` 安装浏览器。macOS 可以先启动 Colima。以下命令在仓库根目录执行。

```sh
npm ci --ignore-scripts
docker pull node:24-slim
npm run bench:serve
```

再次启动只需最后一行。控制台只监听本机。打开 `runs/bench/console.html` 可直接登录，也可访问 [127.0.0.1:6101](http://127.0.0.1:6101/) 并选择 `runs/bench/admin.key`。为每位参测者新建一个会话，按项目选择题组或单题，填写模型与工具版本。把「复制发题提示词」的内容发给 AI。AI 用 curl 读任务，自己下载所需材料和示例、检查、测试并选定最终版本。

参测工具需要能访问评测方的本机回环地址。另一个容器或远程机器上的 127.0.0.1 指向它自己。为参测工具分配独立空目录，隔离仓库、管理凭据和其他会话，盲测时也应限制外网。不要共享管理页面、快捷登录文件或整个 `runs/`。专属链接包含有效凭据，避免贴入公开日志。会话关闭后链接立即失效，归档和历史仍可由组织者读取。

## 项目与交付

| 项目 | 给 AI 的材料与接口 | 冻结和后续处理 |
| --- | --- | --- |
| SwitchRun 单人求解 | `/maps`、`/rules`、`/api`、`/types`、`/example`。上传 `solver.ts`，可用 `?map=practice-1` 指定一图 | 先跑满 15 张公开图。冻结后可在控制台一键运行 27 图正式复测、盲评与收录 |
| SwitchRun 地图设计 | `/kit` 含模拟器和三个内置求解器，`/guide` 为 SDK 说明。上传单图或批量 JSON，也可用单图 ZIP 加 `?id=my-level` | 核对作者证明、同批与公开图重复布局，校准难度。导出包的 `files/submission/` 可用于验收，保密库查重和入库需组织者决定 |
| Arena 双人对战 | `/sdk`、`/rules`、`/maps`、`/opponents`、`/replays/:id`。上传 `agent.ts` | 三图、三对手、换边，共 18 场。冻结要求完整默认种子赛程 |
| Poker Rogue | `/kit`、`/guide`、`/rules`、`/catalog`。ZIP 根目录有 `agent.json` 和离线可运行的完整项目 | 每个会话开发额度 1,000 局。冻结后可在控制台一键跑 1,000 局正式对照、盲评与收录 |
| HTML 交互作品 | `/prompt`、`/images`、`/images/:file`。上传单文件 `artifact.html`（≤ 3 MiB），也支持在控制台直接上传冻结 | 冻结后可一键采集无头浏览器截图与报错，发起盲评裁判并收录到站点 |
| BlackBox | `/questions`、`/query`、`/paper`、`/example`。提交每题的四个预测、规则和 JS 函数 | 领卷后关闭该题查询，整组只判一次。额外 64 个隐藏输入验证程序 |
| BlackBox 工坊 · AI 出题 | `/guide`、`/catalog`、`/example`。提交 1～12 题的 `puzzles.json`（含自然语言 `rule` 与纯 JS `validate/generate/solve`） | 冻结后在控制台依次完成：人工初审文字描述 → 盲写复现百例对拍 → 新上下文不限次自测 → 一键收录到 BlackBox 题库（标明出题模型） |
| 听音复现 · Strudel Ear | `/sounds`、`/sounds/:id.wav`、`/tracks`、`/tracks/:id/audio`、`/check`、`/render`。提交各曲目 Strudel 代码的 `submission.json` | 严格限制代码有效长度与每曲离线 REPL 渲染次数。冻结后可直接从控制台一键收录到站点（附 4 维声学得分与渲染音频） |
| MRBench | `/kit` 包含所选图片、题目与空白答卷，也可经 `/questions` 逐张获取图片 | 只接收答案 JSON，整组一次性交卷，使用原判分器。支持精选、心理旋转专项、Quick PNG 或单题 |
| LLM-as-Judge 盲评 | `/rubric`、`/evidence`、`/files/:file`。提交结构化 `verdict.json` | 下载 `/evidence.zip`，按固定维度打分并冻结。组织者检查匿名性后发题，在原会话选择裁判并收录 |

BlackBox 和 MRBench 的 Agent 测试允许 AI 操作外部工具，单独记录，不并入原有在线 API 实验。两者的 `/check` 只验格式，`/test` 会锁定答卷。

### 从冻结到收录

在已冻结的会话填写参评模型、工具、推理档位和用量并保存。SwitchRun 单人和 Poker 需要先完成正式复测。HTML 的运行态取证可选，控制台会标明已完成、已跳过或失败。

1. 选择「创建盲评任务」前填写裁判模型，可同时记录工具和推理档位。下载证据包，人工核对代码中的署名、作品截图和日志。自动替换已知标识无法保证截图和自由文本完全匿名。
2. 复制裁判发题提示词，交给另一位可以访问本机服务的 AI。裁判在独立空目录通过 `GET /evidence.zip` 一次下载 `rubric.md`、`manifest.json` 和证据，无需管理密钥或仓库。也可以逐项获取。SwitchRun 仅提供脱敏分数和公开图回放。
3. 裁判按[评分细则](rubrics.ts)提交 `verdict.json`，必须有 `summary`、`review`、`scores`、`flags`。各项采用 0 到 100 整数，未发现风险时填空数组。Poker 还须提供 `strategy`。裁判分项独立展示，不参与客观排名。
4. 返回参测会话选择裁判。可在收录前微调评语，公开元数据会标明经人工修订，原始裁决保留在裁判会话。选择「不关联裁判元数据」后可自行撰写评语。切换参评身份、复测批次或评分版本后需重新发起盲评。
5. 点击「确认收录并重建数据」。校验失败会恢复原成绩、模型注册和本次新增的求解器归档。使用同一实验 ID 覆盖时，已归档的求解器必须与原源码相同。站点更新只影响本地文件，公开部署仍通过 Git 完成。

### 组织者手工复测

日常复测可在控制台完成。下列命令用于需要手动检查的情况。

会话目录为 `runs/bench/sessions/<会话编号>/`。冻结后原始文件、结果和提交信息位于 `final/`，历史版本和测试附件位于 `tests/`。导出归档包含提交原文、结果、摘要、附件或回放。归档不含控制台密钥和会话元数据中的凭据。提交文件由参测者编写，对外分享前仍要检查文件内容。

使用 SwitchRun v1 快照复测冻结程序时，在仓库根目录把下列 SESSION 换成实际的会话目录名。Colima 需要能挂载创建临时文件的目录。使用新批次目录以保留旧结果。

```sh
SESSION=替换为会话编号
TMPDIR="$PWD/runs" npm run switchrun:match -- --docker \
  --root archive/switchrun/private/v1 --maps all \
  --solver "runs/bench/sessions/$SESSION/final/solver.ts" --name challenger \
  --out "runs/switchrun/round-$SESSION"
```

制图验收见[SwitchRun 评测操作](../switchrun/README.md)，自动玩家正式评测见[Poker Rogue 操作指南](../../../tools/poker-rogue/README.md)。这两项都不会因为会话提交而自动修改题库或公开成绩。

## 通用协议

专属任务入口为 `http://127.0.0.1:6101/s/<凭据>/task`。以移除末尾 `/task` 的 URL 为 BASE。也支持直接访问根路径接口并使用 `Authorization: Bearer <凭据>`。以下操作只针对当前会话。

- `GET /task` 返回按项目生成的任务和可执行示例。用 `GET /status` 查询状态、测试范围或剩余额度。
- `POST /check` 和 `POST /test` 直接发送原始文件。前者只做项目对应的接口或格式检查。后者成功排队返回 HTTP 202 和 testId。
- `GET /results/:testId` 查询进度和结果。只有状态为 completed 且 eligible 为 true 的测试可提交。一次只运行一批，同一会话忙碌时拒绝并发写入。失败信息在 error 字段中。服务重启时未完成任务记为中断。
- `GET /results` 列出历史。用 `/results/:testId/source` 获取原文，`/results/:testId/files/<文件名>` 获取结果中列出的附件。
- `POST /submit` 发送 `{"testId":"已完成的测试编号"}`，服务核对 SHA-256 后冻结所选版本。用 `GET /submission` 验证冻结记录。每会话只提交一次，之后只读。
- 控制台可查看历史和导出冻结结果。关闭会话会中断现有批次并撤销参测者权限，不能撤销已完成的提交。

## 隔离与验证

默认模式要求本机已有 `node:24-slim`。服务、可信裁判、数据判分和网页运行在宿主机。SwitchRun 求解、制图校准、Arena 策略、Poker 玩家和 BlackBox 的 QuickJS 评分任务使用独立禁网、非 root、只读 Docker 容器，限制 CPU、内存和进程数。Docker 失败时不会自动改为在本机执行。MRBench 无需执行用户代码。Poker 默认使用 Node.js，其他语言可在启动时设置 `POKER_AGENT_IMAGE` 指向本地镜像，需要包含 Node 24 及相应语言的运行时。策略须离线运行，容器内仅有临时可写空间。

`npm run bench:serve -- --port 6102` 会使用独立的 `runs/bench-6102/`。仅测试可信示例时可显式使用 `--local`，存档目录追加 `-local`，Poker 只接受未经改动的示例 ZIP。

控制台管理接口额外提供：
- `GET/POST /admin/models`：列出或注册模型到 `content/models/`
- `GET/POST /admin/benchmarks`：列出评测或创建评测脚手架
- `POST /admin/sessions/:id/upload[?freeze=1]`：直接上传提交文件（如 HTML 作品）并可选立即冻结
- `POST /admin/sessions/:id/evaluate`：触发 SwitchRun 27 图正式复测、Poker Rogue 1,000 局正式对照或 HTML 运行态截图取证
- `POST /admin/sessions/:id/judge`：基于脱敏证据包创建 LLM-as-Judge 盲评会话
- `GET /admin/sessions/:id/evidence.zip` 下载指定裁判的匿名证据包。
- `POST /admin/sessions/:id/publish` 收录并重建站点数据。指定 `judgeSessionId` 关联本次已冻结的裁判，传 `null` 或省略则不关联。

常规验证使用 `npm run check`、`npm test`、`npm run build` 和 `npm run test:browser`。准备镜像并生成题库后可执行以下测试，验证本地项目、正式对局与浏览器控制台，结束时清理临时会话。

```sh
npm run console:build -w site
LLMBENCH_DOCKER=1 LLMBENCH_BROWSER=1 npm test
```

要验证 Poker 的完整流程，可在上面的测试命令中再设置 `LLMBENCH_POKER_FULL=1`。该用例只运行内置可信示例，在临时目录进行 1,000 局正式对照、导出精选回放，并以模拟裁决检查盲评、收录和站点数据。Docker 隔离由独立用例验证。
