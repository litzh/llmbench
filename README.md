# LLMBench

个人 AI 评测站。浏览器与 Node.js CLI 共用 TypeScript 运行器、多协议适配器（OpenAI Chat Completions / OpenAI Responses / Google Gemini / Anthropic Messages）、MRBench 生成和评分算法。站点静态部署到 GitHub Pages，作者通过 Git 发布经过复核的内容。访客导入的实验、HTML 作品和策略成绩只保存在当前浏览器。

开发规划见 [v0.5.x 架构整理实施方案](docs/architecture/v0.5.x.md)，包含六个里程碑、模块依赖和验收标准。当前进度见[架构与迁移记录](docs/architecture/README.md)，包开发、回归样本与测试命令见[开发与验证](docs/development/README.md)。

## 运行网站

使用 Node.js 24 和 npm，在仓库根目录执行以下命令。

```sh
npm ci --ignore-scripts
npm run dev
```

打开 [本地首页](http://127.0.0.1:4321/llmbench/)。修改 `content/` 后重启开发服务，重新生成题库和页面。网站地址由 `SITE_URL` 和 `BASE_PATH` 配置，默认使用 `https://litzh.github.io/llmbench/`。

[Switch · Run 通用求解器](http://127.0.0.1:4321/llmbench/benchmarks/switchrun/)支持[本地 AI 测试和正式复测](http://127.0.0.1:4321/llmbench/benchmarks/switchrun/#test)、[开发和验收保密地图](http://127.0.0.1:4321/llmbench/benchmarks/switchrun/#designer)、[浏览公开地图和回放自己的轨迹](http://127.0.0.1:4321/llmbench/benchmarks/switchrun/#maps)、[导入对抗成绩](http://127.0.0.1:4321/llmbench/benchmarks/switchrun/#arena)和[编辑地图](http://127.0.0.1:4321/llmbench/switchrun/?editor=1)。

## Switch Maze 开关迷宫

[开关迷宫](http://127.0.0.1:4321/llmbench/benchmarks/switchmaze/)提供分档成绩、机关筛选、逐题试玩和答卷回放。点击分数可定位第一次进入不可逆死局的步骤。在「逐题浏览」中复制题目或粘贴路线验证。题库固定为 Switch Maze v3.1 的 40 张原图，每档 10 题，每档普通与松发各 5 题。

[模型测试](http://127.0.0.1:4321/llmbench/benchmarks/switchmaze/#test)与 CLI 共用 Strict 单轮运行器。每题独立发送纯文本，不提供工具，不允许写代码，不自动重试。题面不含最短距离或参考解。手工测试请逐题新开会话，勿把仓库或整组数据交给模型。本项目无需 Docker 或本地 Agent 发题服务。

```sh
npm run bench -- inspect switchmaze
npm run bench -- run switchmaze --suite sample --model example-model --dry-run
npm run bench -- run switchmaze --suite all --model example-model --out runs/maze.json
npm run bench -- score runs/maze.json --out runs/maze-report.json
```

题组可用 `all`、`sample`、`easy`、`medium`、`hard`、`expert`、`normal`、`release`。单题可加 `--case maze-28`。在「我的试验」导入运行器生成的原始实验 JSON 即会重新评分。完整题组可按下文的 `publish-run` 流程收录。导出的报告包含每题的得分、首个死局步号、后续有效步数、各难度与机关的通过率和均分。

[题库与评测口径](content/benchmarks/switchmaze/README.md)记录了三组历史盲测的来源和例外情况。构建时校验题库摘要并重新判分。详细接口与来源见[判题器说明](packages/engine/switchmaze/README.md)。

## 调试模型接口

[ModelKit](https://github.com/litzh/modelkit/tree/357555824c2134f6a748f1084bef62c37f6f104f) 提供浏览器和 Node.js 客户端、独立调试工作台和只监听本机的可选服务。进入 ModelKit 仓库后运行 `npm ci` 和 `npm run dev` 即可离线体验。可用浏览器直连或本地预设上游，编辑消息与原始 JSON、检查流式事件、手动回填工具和对比模型。LLMBench 复用同一套请求与解析实现，调试记录独立于正式评测。见[开发与验证](docs/development/README.md#验证-modelkit)。

## 选择题目、查看榜单和管理试验

- [评测](http://127.0.0.1:4321/llmbench/)按项目展示题目、方法、作品和成绩。需要求解器或外部运行环境的项目提供操作说明和结果入口。
- [榜单](http://127.0.0.1:4321/llmbench/leaderboard/)可切换总榜、正式评测、趣味评测，或指定单个项目。公开成绩按同题或相同专项范围比较。对比分按项目等权汇总，显示参与范围。详见页面内的「排名怎么算」。
- [我的试验](http://127.0.0.1:4321/llmbench/lab/)集中查看当前浏览器的题库批次、专项记录与历史会话。在「成绩对比」导入结果 ZIP，在「Harness 配置」管理默认设置、预设和模型连接，在「导入与备份」迁移试验记录。个人数据不会自动进入公开榜单。

## 在题库中使用 Web Harness

[Web Harness](https://github.com/litzh/web-harness/tree/15dc0115c70e25b1556f72e698d1bc36caa1dc57) 的独立工作台以自由对话为首页，支持模型直连、本地服务、单步调试、工具干预、历史分支和自定义场景。进入该仓库运行 `npm ci` 和 `npm run serve` 即可[离线体验](http://127.0.0.1:4290/)。LLMBench 负责题库、评测隔离、批次调度、复判和成绩管理。

打开 [题库](http://127.0.0.1:4321/llmbench/questions/?bank=all)，可按批次、题型、标签或难度浏览 53 题。要快速走完流程，在「载入题组」选择「入门六题」，点击「配置并测试」后选择「离线演示」，无需 API Key。打开「我的试验 → 成绩对比」可按题号比较多次作答，导出成绩表或复判用的 ZIP。运行与数据管理见 [Harness 工作台](packages/harness/README.md)，新增题目和版本规则见 [题目编写指南](packages/questions/README.md)。

当前启用 9 道 [MRBench 结构题](http://127.0.0.1:4321/llmbench/questions/?bank=mrbench-all)、42 道 [BlackBox](http://127.0.0.1:4321/llmbench/questions/?bank=blackbox-all) 和 2 道数学样题。可通过标签、难度或多个全局题号筛选。预览中的「打开专项评测」可以查看其他问法或手动试玩。浏览分类不会改变已选题目。BlackBox 和 MRBench 综合三问的双视图模式也支持从专项页将当前范围带到题库。配置页可以先检查每题的提示词、题图和专用工具，点击「开始测试」后才会作答。

自行开发 Agent 或接入自定义任务时，可直接使用 [Harness 核心包](packages/harness/README.md#独立使用)。安装项目依赖和 Chromium 后，执行 `npm run test:harness:standalone` 可在独立目录验证 Node.js 与浏览器中的对话、工具、任务和轨迹回放，无需启动网站或生成题库。

## 使用本地工作台

安装依赖后，在仓库根目录执行 `npm run bench:serve`，打开生成的 `runs/bench/console.html`。通用工作台只需要 Node.js 24 和项目依赖。侧栏可以新建对话、选题、比较成绩、编辑题目和收录结果。「模型连接」和「测试任务」支持在本地服务中执行多模型、多配置、多次重复的实验，关闭浏览器后任务继续运行。

操作与数据恢复见[本地工作台](packages/local/README.md)。模型连接与限额见[矩阵测试](packages/local/MATRIX.md)。将成绩写入项目的流程见[成绩收录](packages/local/ADMISSION.md)。

## 用一条链接给 AI 发题

进入本地工作台的「专项评测」。需要运行外部求解器或策略的项目要求 Docker。HTML 截图和 Strudel 离线渲染需要 Playwright Chromium 或 Chrome。首次在仓库根目录安装依赖并准备镜像，以后只需运行最后一行。

```sh
npm ci --ignore-scripts
docker pull node:24-slim
npm run bench:serve
```

打开本机生成的 `runs/bench/console.html`，或访问[本地控制台](http://127.0.0.1:6101/)并选择 `runs/bench/admin.key`。点击「专项评测」，为每个参测 AI 选择项目、创建会话，点击「复制发题提示词」。只给 AI 独立空目录和对应的任务链接。保管好控制台入口、密钥、仓库和其他会话数据。

**参测 AI 和裁判 AI 各用一个仓库外的独立空目录**，只需能访问组织者的本机服务。不要把管理密钥、其他会话链接或项目目录提供给 AI。

1. **发题与冻结**。创建会话，保存参评模型、工具和档位。AI 通过专属链接获取题面、规则和材料，调用接口检查、测试并冻结提交。HTML 也可以直接在控制台上传。
2. **复测与取证**。在原会话中启动 Switch · Run 27 图或 Poker Rogue 1,000 局正式复测。Strudel 在冻结后点击「开始评分」，完成后可直接收录。HTML 作品可采集截图、控制台和页面报错。缺少运行证据时只能做静态评审。
3. **独立盲评**。填写裁判模型，创建裁判会话。先下载证据包检查匿名性，再将裁判的专属提示词交给另一个 AI。评分细则、证据和提交格式都可以通过裁判链接获取。
4. **收录**。返回原会话，核对测试信息和用量，选择裁判、按需编辑评语，确认收录。控制台写入 `content/`、归档 Switch · Run 求解器并重建站点数据。组织者仍需自行复核和发布 Git 变更。

Switch · Run 制图和双人对战、BlackBox、MRBench 也可在控制台发题与冻结。制图另走地图验收流程，Agent 答题记录与在线 API 实验分开管理。

详见[项目差异、隔离范围、正式复测和 API](packages/local/README.md)。手动发题和试跑请参阅 [Switch · Run 单人](domains/switchrun/README.md#向模型发题)、[AI 制图](domains/switchrun/README.md#准备候选地图)和 [Poker Rogue](tools/poker-rogue/README.md)。

## Strudel Ear 听音复现

[Strudel Ear 独立项目](https://github.com/litzh/strudel-ear/tree/25bed8b7806e4620ffdbdee53f80fdcaa1a9cec6)包含听音挑战、自由创作、Live Coding、只读音符事件、出题工坊、AI Runner、批量模拟和多版本回放。在该仓库运行 `npm ci` 和 `npm run dev` 即可试玩。LLMBench 通过固定提交复用音频引擎、游戏规则和界面。参见[开发与验证](docs/development/README.md#验证-strudel-ear)。

[听音复现](http://127.0.0.1:4321/llmbench/benchmarks/strudel-ear/)支持试听、离线试玩和逐曲对比。控制台可选择单曲、自选多曲或全套。曲目集合相同的成绩进入同一榜单，顺序不影响分组。正式评分和归档流程见[本地控制台](packages/local/README.md#听音复现)和[评分规则](content/benchmarks/strudel-ear/README.md)。

在 [catalog.ts](domains/strudel-ear/catalog.ts) 维护曲目元数据，在 [tracks.ts](domains/strudel-ear/tracks.ts) 维护正式曲参考代码，目标 WAV 随仓库一起提交。站点和发题接口只提供示范曲的参考代码。任何能访问仓库的人都能阅读正式曲源码，组织评测时请限制参测环境访问仓库。

## BlackBox 黑盒解谜

[BlackBox 独立游戏](https://github.com/litzh/blackbox/tree/1434b959ee21eca0b7c463eb1b5ea7ef40a20276)提供手动解谜、AI 演示、批量模拟、出题工坊和回放，附带 6 道示例题。可在独立仓库运行 `npm ci` 和 `npm run dev` 直接试玩。LLMBench 通过[评测接入层](domains/blackbox/README.md)使用同一套规则和组件，单独管理正式题库、模型连接、隔离、调度、审核和成绩。

[出题工坊](packages/local/README.md#blackbox-工坊收录)要求依次冻结候选题、人工初审、冻结一致的盲写复现、在新上下文中完成并冻结自测、逐题复核源码并确认收录。自测未解出的题可保留真实结果收录。

在出题会话点击「选择自测与导出题目」，勾选一题或多题即可创建独立的自测会话。自测每题至少查询 3 个不同的非公开样例输入，最多查询 60 次。重测保留历史，逐题采用最近冻结的成绩。建议额度需人工确认才会生效。正式考试的查询规则不变。

需要手动审题时，勾选盲写一致且已冻结的题，点击「导出题目 TS」即可下载 ZIP。自测冻结前导出的是待审版，冻结后重新导出会附上真实成绩。导出不写入题库，也不占用题号。

打开[手动试玩](http://127.0.0.1:4321/llmbench/benchmarks/blackbox/)可以直接输入数字或绘制图案。点击「调用 F」查看结果，领取试卷后提交 4 个预测。切换例题保留当前页面的试玩进度，刷新后重置。

第 01 题「奇怪的数字」用于验证查询、领卷和交卷流程。至少查询一次才能领取这道题的试卷。批量测试时该题单独计分。精选题组按难度 3、4、5 分别选取 2、5、3 题。

每题按固定种子准备 128 个候选输入，不含题面样例。领卷时先排除本局所有查询，再用特征相近的备用输入替换冲突项，保留其余用例的顺序。手动领卷和用完额度自动领卷都遵循同一规则。模型实验保存实际发放的 4 个输入和 64 个复测输入。

[模型测试](http://127.0.0.1:4321/llmbench/benchmarks/blackbox/#test)支持单题、精选题组和全部题目，使用兼容 Chat Completions 的多轮工具接口。领卷或达到查询上限后，运行器拒绝所有后续工具调用。浏览器分别核对预测答案，并在独立 Worker 的 QuickJS 环境中运行模型提交的 JavaScript 函数。程序另测 64 个输入，使用 8 MiB 内存限额和 1 秒执行时限。完整实验可在「我的试验」导出、导入和重新评分。

新增一题只需在 [puzzles](content/benchmarks/blackbox/puzzles/) 放一个带编号的 TypeScript 文件，然后运行 `npm run blackbox:check`。运行 `npm run blackbox:kit` 可将[出题说明和 AI 提示词](content/benchmarks/blackbox/AUTHORING.md)、[数字模板](content/benchmarks/blackbox/templates/puzzle.ts)和 [JSON 模板](content/benchmarks/blackbox/templates/json.ts)合并成一个 Markdown 附件。

黑盒浏览器记录保存题库版本、题目指纹、题面、提示词和逐项判分。导入与当前题库一致的记录会核对查询和试卷并重新评分；题库版本或题目指纹不匹配的旧记录不再导入。

例题在浏览器本地执行，静态资源包含规则及测试数据，不适合作为保密题库。

## 用自己的模型测试

1. 在[空间推理 · MRBench](http://127.0.0.1:4321/llmbench/benchmarks/mrbench/)、开关迷宫或黑盒解谜页面点击「模型测试」。每次打开都从「新建连接」开始。可以手动选择本地预设，也可以选择接口协议（OpenAI Chat Completions / OpenAI Responses / Google Gemini / Anthropic Messages）并填写服务地址、API Key 和模型 ID。本机回环地址可用 HTTP。
2. 点击「保存预设」可在同一浏览器和站点下共享接口协议、地址、模型及思考档位、温度、输出上限、流式输出等参数。选择已有预设后可以改名、更新或删除。测试范围、协议、时限、并发等实验设置独立于预设。续跑时沿用原实验参数，并校验服务地址。
3. 空间推理可从「短结构」标签开始，也可以按难度、状态筛选，跨筛选勾选后一起测试。Strict 每题单轮，Checkpoint 可调用计时和暂存工具。黑盒解谜支持单题、精选题组或全部题目，按顺序执行。思考档位留空时不发送档位参数；部分协议支持高级设置中的 `thinking`。
4. 「检测连接」会发送 1～2 次独立的请求，可能计费。空间推理的双视图与含图的投影题组使用测试图片，纯 DSL 题组只发送文本，Checkpoint 还会验证工具往返。黑盒使用模拟领卷工具并检查关卷后的终答，检测不消耗题目额度。服务接受请求无法证明它实际使用了指定思考档位。
5. 核对题数和请求上限后点击「开始测试」。测试期间请保持页面打开。停止会取消浏览器请求，服务商仍可能计费。实验记录可以在「我的试验」查看或导出。

**密钥与网络**　默认不保存密钥。只有勾选「在此浏览器记住密钥」并保存或更新预设后，密钥才会以明文写入此站点的 localStorage。同源脚本可读取，请勿在共享设备上使用。选择预设后取消勾选会立即删除其中保存的密钥，当前表单仍可使用。更换服务地址会清空密钥输入。密钥不随实验记录导出，请勿在服务地址、名称或模型等字段嵌入凭据。浏览器直连要求供应商允许当前来源的 CORS 请求及对应鉴权请求头（Anthropic 协议会自动附带 `anthropic-dangerous-direct-browser-access: true`，Gemini 使用 `x-goog-api-key` 请求头），建议使用临时限额密钥。

## 命令行

先查看可用题组或在不调用模型的情况下检查设置。

```sh
npm run bench -- list
npm run bench -- inspect mrbench-structures --suite combined-original
npm run bench -- run mrbench-structures --model example-model --suite combined-original --dry-run
```

真实运行前由当前终端或密钥管理器提供对应密钥环境变量（`OPENAI_API_KEY`、`GEMINI_API_KEY` / `GOOGLE_API_KEY` 或 `ANTHROPIC_API_KEY`），可用 `--api openai-chat|openai-responses|gemini|anthropic` 切换接口协议，并用 `--base-url`（或 `OPENAI_BASE_URL` / `GEMINI_BASE_URL` / `ANTHROPIC_BASE_URL`）指定地址。API Key 不接受命令行参数。未传 `--model` 时，模型 ID 按协议从 `OPENAI_MODEL`、`GEMINI_MODEL` 或 `ANTHROPIC_MODEL` 读取。CLI 只读取所选协议的专用密钥，只有回环服务允许不提供密钥。Gemini 完整地址中的模型名必须与实验模型 ID 一致。

```sh
npm run bench -- run mrbench-structures --model example-model --suite combined-original \
  --protocol checkpoint --reasoning-effort high \
  --timeout 600 --concurrency 2 --max-retries 0 \
  --out runs/sample.json

npm run bench -- resume runs/sample.json
npm run bench -- score runs/sample.json --out runs/report.json
npm run bench -- compare runs/sample.json runs/another.json
```

- MRBench 用 `--suite` 选择问题和输入形式，默认 `combined-original`。用 `--tag 有闭环` 或 `--case Q0109,Q0113` 选题，同时提供两者时取交集。
- `--api` 指定接口协议（默认 `openai-chat`），`--base-url` 指定服务地址，`--no-stream` 关闭 SSE，`--no-stream-usage` 兼容不支持流式计量的 OpenAI Chat 服务。
- `--thinking enabled|disabled`、`--reasoning-effort`、`--temperature` 按需设置。`--max-tokens` 与 `--max-completion-tokens` 二选一。`--rpm` 按请求限流。
- `--input-price` 和 `--output-price` 以美元每百万 Token 为单位。只有用量完整且提供价格时才显示费用估计。缺失的计量不会按免费计算。
- 不指定 `--out` 时自动写入 `runs/<UUID>.json`。Ctrl+C 会中断并保存进度。若进程被强制终止，先确认没有运行中的同一实验，再清理对应的 `.lock` 文件。请勿在多个进程中同时操作同一个文件。
- `resume` 读取原实验参数，需要重新提供同一服务地址及密钥。已完成的题目保留原结果。中断时未收到完整响应的请求可能再次计费。Checkpoint 续跑沿用原截止时间，已过期的题目直接离线结算。如果供应商需要无法持久化的临时会话内容，中断后该题会记为接口错误。
- `compare` 使用相同题库、协议和时间预算下的共同题号。`score` 可直接读取网页导出的 JSON，网页也可导入 CLI 完成的原始实验 JSON。请保留原始实验，评分报告仅用于阅读。

## 新增内容与发布结果

日常收录建议使用本地控制台。也可以用 CLI 注册模型、新建评测和导入结果。通用指标表使用 CLI 导入客观成绩。

```sh
# 1. 查看或注册模型（写入 content/models/<id>.yaml）
npm run bench -- models
npm run bench -- models add claude-4-5-sonnet "Claude 4.5 Sonnet"

# 2. 新建评测脚手架（支持通用指标表 metrics、单文件作品 html、固定题库 exact）
npm run bench -- new-benchmark my-bench --title "我的评测" --kind metrics --topic agent --category formal

# 3. 统一收录结果（支持自动触发 Switch · Run 27 图 / Poker Rogue 1000 局复测、归档源码并校验构建）
npm run bench -- publish switchrun --model claude-4-5-sonnet --effort high --tool "Claude Code" --solver ./solver.ts
npm run bench -- publish poker-rogue --model claude-4-5-sonnet --submission runs/poker/submission
npm run bench -- publish cast-infinity --model claude-4-5-sonnet --html ./artifact.html --review ./review.md
npm run bench -- publish my-bench --model claude-4-5-sonnet --results ./results.json
```

脚手架默认的 `results.json` 示例为 `{"metrics":{"score":87.5,"pass-rate":0.9}}`。已完成 Switch · Run 复测时，提供 `--match-dir` 和原始 `--solver` 即可复用结果。

其中 `scoring: metrics` 为**通用声明式指标表评测**，只需在 `benchmark.yaml` 中声明 `metrics.primary`、`order` 和 `columns`，站点会自动渲染榜单、详情与评语，无需新增前端组件。

模型和评测 ID 使用小写字母、数字和中划线。只有实验目录名（实验 ID）还允许用点分隔字母或数字，例如 `kimi-k3.1-pro-high-kimi-code`。网站和 CLI 都会保留版本号中的点。历史重构前的旧模型成绩统一归档在 [archive/legacy-runs/](archive/legacy-runs/README.md)。

主题放在 `content/topics/<id>.yaml`，模型放在 `content/models/<id>.yaml`。二者使用 `name` 字段。模型名称用连字符分隔，例如 `Kimi-K3.2-Flash`。思考档位单独记录在实验的 `effort` 中，网站显示为 `Kimi-K3.2-Flash (high)`，未记录时省略括号。`run.yaml` 的 `model` 可以填模型 ID，也可以填已注册的完整名称，区分大小写。例如 `deepseek-v4-1-flash-1214` 和 `DeepSeek-V4.1-Flash-1214` 对应同一条模型记录。名称和 ID 不能与其他模型重名。演示模型和相应实验同时设置 `example: true`，不计入公开模型列表。服务商凭据不放进 `content/`。

### 单条提示词和多题评测

在 `content/benchmarks/<id>/` 中提供 `benchmark.yaml`，同目录放 `prompt.md` 或按文件名排序的 `cases/*.md`。可选 `cover.svg` 作为封面，`README.md` 支持空行分段和独立的二级标题。

`category` 决定首页分区和模型页筛选。聚焦特定能力、按统一标准自动评分的项目用 `formal`（正式评测），综合挑战和作品展示用 `fun`（趣味评测）。`topic` 独立标注能力主题。分类不影响题库摘要和评分。

```yaml
id: arithmetic
title: 算术推理
topic: spatial
category: formal
execution: browser
scoring: exact
```

手写精确匹配题在题面头部声明字符串答案。自动生成 `all` 题组。

```markdown
---
id: first
title: 第一题
answer: "3"
---
1 + 2 等于多少？只返回数字。
```

外部作品评测使用 `execution: external`、`scoring: manual` 和 `output: html`。单一提示词可以省略头部。作品目录 `runs/<实验ID>/` 包括 `run.yaml` 中的 `model`、`date` 和一份 `artifact.html`。多题使用 `artifacts/<题号>.html`。HTML 需自包含且不超过 3 MiB，构建后仅以 JSON 形式发布。公开作品会在沙箱中自动运行，导入的本地作品需主动点击预览。请只预览可信文件。

[魔金永](content/benchmarks/cast-infinity/) 展示了带外观图和独立参考实现的评测。

- 在 `benchmark.yaml` 的 `images` 中列出共享的 PNG 文件名 `file` 和图名 `title`。原图放在 `images/` 下。构建时按清单生成下载包，图片摘要计入题库版本。
- 在 `sources` 中用 `title` 和 `url` 标明资料来源。来源链接与提示词、图片下载包分开，构建时不会获取远程文件。
- 在参评作品的 `run.yaml` 中可用 `tool` 和 `effort` 记录工具及思考档位。独立参考实现设置 `reference: true`，并在 `review.md` 说明生成条件。参考实现可以并排查看，不计入模型统计、模型页和最近更新。

### Switch · Run 通用求解器

[Switch（开关）](https://github.com/litzh/switch)可以独立游玩、制图、运行 AI、批量模拟和回放。Run 是横版玩法，包含单人和 Arena 双人竞速。LLMBench 使用同一套组件和 Runner，负责隔离、评测集、调度与成绩。命令、网址和历史数据继续使用 `switchrun`。详见[接入与验证](docs/development/README.md#验证-switch)。

每份 TypeScript 程序用同一个接口挑战一组地图。开发时只向模型提供任务目录，内含[任务说明](domains/switchrun/kit/TASK.md)、[规则](https://github.com/litzh/switch/blob/a19bb6e0627d3f7b299f7c3c42fac0d1bd2add20/src/run/kit/RULES.md)、[提交接口](domains/switchrun/kit/API.md)和测试客户端。程序根据地图自行模拟，一次返回完整操作。15 张公开图可以反复试跑。提交冻结后，组织者用未向参评者开放的保密图单独排名。

`npm run switchrun:serve` 在本机启动开发裁判并生成 `runs/switchrun/dev/`。`npm run switchrun:match -- --out runs/switchrun/demo` 用公开求解器挑战公开地图。在「正式提交」点击「导入对抗成绩」，选择输出目录里的 `results.json` 即可查看。私有报告 `report.json` 留在组织者本机。

当前评测集 v1 使用 15 张公开图和 12 张保密图。「求解器对比」展示三个[内置求解器](domains/switchrun/README.md#更新内置基准)在这两组地图上的成绩，与模型提交分开排名。

开发服务默认只提供公开图。旧版 3 张保密图已转入独立补测库，冻结提交后可用 `--extra-maps <补测图目录名>` 追加一张匿名图，或用 `--extra-maps private` 追加全部补测图。详见[赛后补测与留出验证](domains/switchrun/README.md#赛后补测)。

制图者可以使用[独立制图包](domains/switchrun/designer/TASK.md)，也可以在编辑器中通关后导出 ZIP。组织者先用 `review` 复验、查重和校准，核对本地报告后用 `admit --confirm` 入库。制图工具含官方模拟器，只发给制图者。详见[保密地图验收步骤](domains/switchrun/README.md#开发和验收保密地图)。

正式复测用 `--maps all --solver <程序路径> --name <参评编号>` 单独测试一份提交（或在本地控制台点击「开始正式复测」）。在 `run.yaml` 声明[评测集版本](content/benchmarks/switchrun/map-sets.json) `map_set: v1`。除脱敏成绩外，可以一并收录同批次的 `replays.json`，在「正式提交」播放已通关的公开图解法，对比其他模型或内置求解器的路线。保密图仅展示匿名成绩。详见[维护地图、运行对抗和收录成绩](domains/switchrun/README.md)与[评测口径](content/benchmarks/switchrun/README.md)。

每次收录 Switch · Run 正式成绩时，按[归档步骤](domains/switchrun/README.md#收录正式提交)保存冻结源码。[仓库归档](archive/switchrun/)还按评测集版本保存保密图及作者证明，网页和开发包不包含这些文件。独立测试时只给参测模型开放任务目录和本机开发服务，隔离仓库与外网。

### Poker Rogue 直接闯关

打开 [直接闯关](http://127.0.0.1:4321/llmbench/benchmarks/poker-challenge/)，从 20 个挑战中选择一项。点「离线演示」可观察随机开局和使用同一种子的练习，无需 API Key。点「模型测试」配置支持工具调用的模型。Web Harness 将当前玩家视角、行动结果和笔记发送给模型，由模型直接做每一步决定。

每开一局都计次，包括放弃和固定种子练习。只有随机局击败底注 8 首领才结束挑战，按累计次数升序排名。每个挑战单独计分，次数相同并列。记录仅保存在当前浏览器，可以在「我的试验」导出或导入。详见[规则](content/benchmarks/poker-challenge/README.md)。

默认每次运行最多 240 轮。切换阶段、刷新页面、暂停和续跑不重置挑战次数。需要持续运行时可勾选「持续到通关」，请留意模型服务费用并保持页面打开。

### Poker Rogue 求解器测试

[Poker Rogue](content/benchmarks/poker-rogue/) 使用 `execution: external`、`scoring: poker-rogue` 和 `output: json`。浏览器可查看成绩、切换到达率曲线、下载逐局 JSON，在「我的试验」导入同组成绩。随机和贪心是参考基线，不计入公开模型。每种策略使用相同的 1,000 个公开种子。详见[评测口径](content/benchmarks/poker-rogue/README.md)和[接口及成绩格式](content/benchmarks/poker-rogue/protocol.md)。

[独立游戏](https://github.com/litzh/poker#开始游戏)可手动闯关、让 AI 接管、批量比较策略及导入回放。LLMBench 直接使用游戏包的 Runner、图鉴和回放组件，负责隔离参赛策略、调度、评测集和成绩管理。正式回放按同一批次的动作生成，无需 Python。

**本地试跑**需要 Node.js 24 或更高版本。在仓库根目录安装依赖时，npm 会下载[锁定的 Poker 游戏包 0.1.0](https://github.com/litzh/poker/tree/6b7678c734b2508de19bc43e28fe3f11c87fb581)，无需单独克隆。首次使用时自动在本地编译，也可运行 `npm run build:poker` 提前构建。

```sh
npm ci --ignore-scripts
npm run poker:serve
```

保持服务运行，另开终端从仓库根目录测试一局示例。报告写入 `runs/poker-local/dev-runs/`，计入 `local` 的开发额度。详见[本地试跑指南](tools/poker-rogue/README.md)和[外部引擎配置](tools/poker-rogue/README.md#引擎和连接)。

```sh
cd runs/poker-local
node test.mjs ./examples --games 1
```

**给其他模型出题**时，运行 `npm run poker:serve -- --model model-a --workspace runs/model-a`。服务会准备任务文件和本次连接信息。只把独立工作目录开放给该模型，使用 [prompt.md](content/benchmarks/poker-rogue/prompt.md) 原文发题。任务包包含[玩家手册](https://github.com/litzh/poker/blob/6b7678c734b2508de19bc43e28fe3f11c87fb581/kit/RULES.md)和 335 条可离线查询的图鉴。模型可用 `node test.mjs ./submission --games 100` 试跑并分析失分，每个模型累计最多 1,000 局。另可运行 `npm run poker:kit` 导出无凭据的通用 ZIP。收回 `submission/` 后，用独立的公开对照组生成网站成绩。详见[评测操作指南](tools/poker-rogue/README.md)。

网站只分发公开成绩、回放和模型任务资料。为保持原随机序列，历史基线使用游戏包的 Python 示例复测。以下命令需要 uv 和 Python 3.10+。第一条命令复测并比对已有文件，第二条重新导出到独立的本地目录。

```sh
uv run --no-project tools/poker-rogue/export.py --check
uv run --no-project tools/poker-rogue/export.py --out runs/poker-rogue
```

省略 `--check` 和 `--out` 会更新 `baselines/`。导出器只选取首局、各自单手最高分局和贪心推进最远的对局，按相同种子保留双方的玩家可见记录。构建时检查每一局的种子与字段，重新汇总成绩，并校验精选回放。回放按需加载，按动作序号同步，先结束的一方停留在终局。

新增模型成绩时，将 `run.yaml` 与 `results.json` 放入本题的 `runs/<实验ID>/`。模型注册、用量和附加提示词与其他外部评测相同。可选的 `strategy.md` 与 `review.md` 显示在「策略与评价」。在同目录的 `replays/` 放入[与贪心对照的精选回放](tools/poker-rogue/README.md#5-制作模型与贪心策略的同种子回放)，即可从「对局回放」切换比较组合。公开前请检查策略名、提示词、评价和导出数据，不要放入本地路径、模型提交源码、凭据、原始日志、存档或素材。

### 给作品补充用量与评价

每次外部实验的结构化数据放在 `runs/<实验ID>/run.yaml`。下面是魔金永的记录示例。`usage`、`execution` 与 `judge`（盲评裁判元数据）都可省略，数值按整次实验填写。

```yaml
model: DeepSeek-V4.1-Flash-1214
date: 2026-12-17
tool: DeepSeek Harness 0.3.0-rc.3
effort: high
usage:
  elapsed_seconds: 5458
  input_tokens: 99240
  cached_input_tokens: 61928064
  output_tokens: 284925
  total_tokens: 62312229
  cost_usd:
  note: 缓存命中量由总量减去未命中输入和输出推算。
execution:
  turns: 1
  human_interventions: 0
```

- 有独立的缓存统计时，`input_tokens` 填未命中的输入，`cached_input_tokens` 填命中的输入。四个 Token 字段都填入时，构建会检查总量是否等于两类输入与输出之和。如果供应商只提供总量，可以只填 `total_tokens`。不确定的分项留空。
- `elapsed_seconds` 以秒计，`cost_usd` 以美元计。省略或留空的数值不会显示，显式填 `0` 会显示零值。`note` 可用于说明统计口径或推算依据。
- `turns` 记录交互轮数，`human_interventions` 记录人工干预次数。MRBench 等自动运行的评测从 `experiment.json` 计算用量，不接受手填统计。
- `review.md` 用于生成条件、试玩观察和详细评价（可由控制台 LLM-as-Judge 盲评自动生成后人工微调）。支持 Markdown 标题、列表、强调、引用、代码、表格和 HTTP(S) 链接。页面不执行内嵌 HTML，不加载评价中的外部图片。

### 记录附加提示词

如果生成外部作品时给模型发过后续提示，在对应的 `runs/<实验ID>/run.yaml` 顶层添加 `additional_prompts`，按实际发送顺序排列。每一项对应一条消息。下面的示例展示三种写法，可以混用。

```yaml
additional_prompts:
  - 请检查两个内环的初始朝向。
  - title: 复查碰撞
    text: |-
      请检查旋转的**整个过程**。
      - 对照月牙缺口与弧槽的深度。
      - 用同一套判定验证手动操作和自动演示。
  - title: 复测
    file: follow-up-3.md
```

短提示可以直接写成字符串。带标题时用 `text` 或 `file` 二选一，`title` 可省略。两种来源都支持 Markdown。`file` 只接受与 `run.yaml` 同目录的非空 `.md` 文件，发布时记得一起提交。构建会把原文写入公开的作品详情，请先检查是否包含敏感信息。

点击作品卡片的「附加提示词」可按顺序选择、查看排版或原文，并单独复制。勾选「隐藏名称」后入口隐藏。省略此字段时页面保持原样。附加提示词只用于记录，不会改变原题、题库摘要或交互轮数。MRBench 等自动评测不接受该字段。

### 通过 Git 发布模型实验

先注册模型，再将网页或 CLI 的完整实验转换成公开数据。

```sh
npm run bench -- publish-run runs/sample.json --model-id my-model --id 20261217-first
npm run check
npm run build
```

此命令校验题库、题号、版本和完成状态，在评测的 `runs/<实验ID>/` 下写入 `run.yaml` 和 `experiment.json`。MRBench 必须完成本次所选的全部题号，发布记录将保留这份清单。其他推理评测要求完成整个题组。请核对模型归属、回答原文和检查点是否适合公开，再提交 Git。只写入本地文件，不会自动推送。网站每次构建都由共享评分器重新计算结果。

## MRBench 与复现

首页与新建试验只有一个[空间推理入口](http://127.0.0.1:4321/llmbench/benchmarks/mrbench/)。每个结构只有一个全局题号。先按标签或难度筛选，直接测试筛选结果，或勾选题目跨筛选组卷。手动勾选优先。「测试本题」仅运行右侧当前题。问题和输入形式可以在预览区或测试弹窗中切换。

使用本地控制台的「题目工坊 → 新建结构题」可直接搭建、导入或编辑结构，验证并发布后自动进入统一题库。详见[按题管理和迁移说明](docs/architecture/mrbench/README.md)。

综合三问共用同一份材料。提交方块数、直角拐点数与辨识选项，报告显示分项和整题全对率。也可以只考一项，例如单独重建 VoxLang。双视图、线稿、投影坐标与图文组合按相同结构和选项顺序配对。多种输入依次运行，各自保存记录。暂停或停止后未开始的组需要另行选择。

```sh
npm run bench -- run mrbench-structures --model example-model --suite count-dsl --tag 短结构 --dry-run
npm run bench -- run mrbench-structures --model example-model --suite combined-original --case Q0109,Q0116 --dry-run
npm run test:rotation
```

[结构题管理指南](docs/architecture/mrbench/README.md)说明如何使用 [Rotation](https://github.com/litzh/rotation) 编辑方块和差异选项、导入结构、更新原题、核对历史映射。当前版本通过仓库内的源码归档锁定 Rotation，见 [依赖说明](vendor/README.md)。

- 每次实验保存题库摘要、所选结构的材料和答案摘要、题号顺序、服务地址摘要及引擎版本。增加其他结构或调整检索标签后，未改题目的实验仍可导入和续跑。题面、图像或评分键不一致时拒绝跨版本复用。
- 旧版 diagnostic-v1、authored-v1 和 projection-v1 仅供查阅与复判。归档文件保留原始摘要、图片和判分键。与新结构的对应关系用于追溯，历史成绩不并入新题。

- Strict 单轮不使用工具。Checkpoint 提示模型尽早暂存，每轮最多一次，单题合计最多 8 次。所有续轮、后续限流和重试共享同一个时限。按 50%、80%、95% 给出不同提醒，最后阶段或第 8 次工具调用后只允许交卷。工具不会提供判题反馈。正常终答优先，只有超时可以恢复最后一个格式有效的候选。超时恢复和各时间点曲线由评分器复算。
- 旧版 Python 的开发答卷不计入新版本。新格式使用单个带版本的 JSON 文件。旧版程序及原始数据格式可查阅 Git 提交 `ed9b5e9`。

## 目录与验证

| 目录 | 分工 |
| --- | --- |
| `packages/common/` | 通用标识符校验、规范化序列化和摘要 |
| [`packages/model/`](packages/model/README.md) | ModelKit 入口与既有实验配置兼容 |
| [`web-harness`](https://github.com/litzh/web-harness/tree/15dc0115c70e25b1556f72e698d1bc36caa1dc57) | Agent、任务执行、沙箱、工作台、调试与回放，见[平台说明](packages/harness/README.md) |
| `packages/workbench-ui/` | 站点与本地控制台共用的评测工作台 |
| [`packages/sandbox/`](packages/sandbox/README.md) | Switch、Poker 和 BlackBox 共用的 Docker 运行参数、取消和清理 |
| `domains/switchrun/` | Switch · Run 评测协议、地图集、隔离执行和成绩管理 |
| [`domains/poker/`](domains/poker/README.md) | 正式种子、策略成绩校验和统计 |
| [`domains/strudel-ear/`](domains/strudel-ear/README.md) | 曲目目录、参考程序、题组与榜单统计 |
| [`packages/questions/`](packages/questions/README.md) | 通用题型注册、附件、版本、任务与评分 |
| `domains/blackbox/` | 黑盒题型注册、模型协议接入与旧版兼容入口 |
| `packages/catalog/` | 为各宿主装配可信题型和实验服务 |
| `packages/experiments/` | 实验计划、作答、评价、动态比较和 ZIP 交换 |
| `packages/engine/` | 旧版限时答题协议、评分及专项兼容入口 |
| [`tools/poker-rogue/`](tools/poker-rogue/README.md) | 连接[独立引擎](https://github.com/litzh/poker)、开发服务、策略评测与回放导出 |
| [`modelkit`](https://github.com/litzh/modelkit/tree/357555824c2134f6a748f1084bef62c37f6f104f) | 四种模型协议、消息、工具调用、流式输出与用量，附独立调试工作台 |
| [`strudel-ear`](https://github.com/litzh/strudel-ear/tree/25bed8b7806e4620ffdbdee53f80fdcaa1a9cec6) | 独立音乐工作台、离线合成、声学判分、出题与听音 Runner |
| [`rotation`](vendor/README.md) | 独立积木工坊、出题、投影制图、几何判分与解题 Runner |
| `apps/cli/` | 命令行参数、调用、输出与退出状态 |
| `apps/harness-demo/` | [独立 Agent 示例](apps/harness-demo/README.md)，支持内存与浏览器存储 |
| `packages/publishing/` | 题库读写、模型登记、发布与归档、静态编译及共享复测 |
| `packages/local/` | 本机任务、复测、证据包、盲评与会话收录 |
| `apps/console/` | 本地控制台、HTTP 服务和项目注册，独立构建 |
| `apps/site/src/` | Astro、React、Web Worker 和 Dexie |
| `tests/`、`apps/site/tests/` | 核心测试和使用本地模拟 API 的跨端测试 |

可用 `npm run test:model` 和 `npm run test:harness` 分别验证模型协议与 Harness 运行时。完整验证流程见[开发与验证](docs/development/README.md)。

```sh
npm run check
npm test
npm run build
npx playwright install chromium
npm run test:browser
npm run preview
```

[GitHub Actions](.github/workflows/pages.yml) 使用 Node.js 安装锁定依赖、缓存生成资源、运行类型检查及自动化测试，默认分支通过后发布 `apps/site/dist/`。测试只使用本机模拟服务，无需设置模型密钥。
