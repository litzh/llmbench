# Poker Rogue 评测操作指南

本仓库提供开发服务、示例策略和正式评测工具。安装依赖时，npm 会下载[锁定的 Poker Rogue 游戏包 0.1.0](https://github.com/litzh/poker/tree/6b7678c734b2508de19bc43e28fe3f11c87fb581)，无需单独克隆或配置模型密钥。以下是手动试跑与评测流程，使用[统一控制台](../../packages/local/README.md)时可跳过手动发题。通用任务 ZIP 只含模型写策略时需要的文件，单独解压无法启动服务。

## 通过本地控制台完成评测

组织者准备 Node.js 24、Docker 和 `node:24-slim` 镜像，在仓库根目录执行 `npm ci --ignore-scripts` 安装依赖，再运行 `npm run bench:serve`。参测 AI 和裁判 AI 分别使用可访问本机服务的独立空目录，不需要仓库、引擎或管理密钥。

1. 为参测 AI 创建 Poker Rogue 会话，发送控制台生成的发题提示词。AI 通过自己的链接下载说明和图鉴，上传策略 ZIP 试跑并冻结。
2. 冻结后点击「正式复测」。协议检查和每局策略都使用独立的禁网容器，默认使用 `node:24-slim`。其他语言可提前用 `POKER_AGENT_IMAGE` 指定包含 Node.js 24 和相应运行时的本地镜像。Docker 不可用时评测会停止。本机示例模式仅接受未改动的示例。
3. 服务保留 1,000 局对照的统计，按正式对局当时的动作导出最多四组与贪心策略的同种子回放。超时和异常对局计入成绩，可选回放限正常完成的对局。
4. 复测结束后创建盲评会话，向裁判 AI 单独发送该会话的任务链接。裁判按链接读取证据和评审细则，冻结评语后由组织者在控制台核对并收录。

## 先用示例策略跑一局

安装 **Node.js 24 或更高版本**（含 npm）。从 [GitHub 仓库首页](https://github.com/litzh/llmbench) 选择 **Code → Download ZIP**，解压后在含 `package.json` 的项目根目录打开终端。也可以用 Git 获取同样的文件。

```sh
git clone https://github.com/litzh/llmbench.git
cd llmbench
```

**终端一** 在仓库根目录安装依赖并启动服务。首次下载或锁文件更新时执行第一条命令，以后可以直接启动。

```sh
npm ci --ignore-scripts
npm run poker:serve
```

看到 `taskVersion`、`port` 和 `quota` 后保持服务运行。默认模型 ID 是 `local`。服务会在 `runs/poker-local/` 准备任务包和当前连接文件，只监听本机回环地址。这个端口供试跑程序使用，无需用浏览器打开。

**终端二** 同样从仓库根目录开始。前两条 Node 命令分别查询余额和离线检查示例，最后一条才会扣除一局。

```sh
cd runs/poker-local
node test.mjs --status
node check.mjs ./examples
node test.mjs ./examples --games 1
```

首次运行成功后，`summary.completed` 为 1，`quota.remaining` 为 999。即使示例策略输掉对局，也算正常完成。`out` 指向 `dev-runs/` 下的报告目录，打开 `report.json` 看汇总，打开 `traces/1.jsonl` 看首局决策。每次运行都会创建新目录。回到终端一按 Ctrl+C 停止服务。

要测试自己的策略，把含 `agent.json` 的完整程序放在 `runs/poker-local/submission/`，将终端二命令中的 `./examples` 换成 `./submission`。本机试跑只生成开发报告，网页导入需要[正式对照](#3-统一跑正式对照)生成的 `results.json`。

### 引擎和连接

- 服务、正式评测、图鉴检查和回放导出优先使用 `--engine` 指定的目录，其次读取 `ENGINE_ROOT`，两者均未设置时使用锁定依赖。首次使用时自动在本地编译，也可运行 `npm run build:poker` 提前构建。
- 外部引擎请指向含 `package.json` 的安装目录或源码目录，例如 `npm run poker:serve -- --engine /path/to/node_modules/poker-rogue-engine`。版本必须为 `0.1.0`。指定目录缺少服务入口或版本不符时，工具会在试跑前报错。
- 网页、内置策略、批量模拟、策略协议和回放由[独立游戏](https://github.com/litzh/poker)提供。覆盖引擎路径只更换服务和用于核对的模块。Runner、规则资料和回放组件来自锁定包。直接运行仓库脚本前请先执行 `npm run build:games`。
- 控制台和正式复测用 Node.js 生成回放。历史基线复测保留原 Python 示例和随机序列，使用 `uv run --no-project tools/poker-rogue/export.py --check`。
- 如果提示连接失败，检查终端一是否仍在运行，终端二是否进入了对应的任务目录。服务重启会更换端口和令牌。使用过独立 ZIP 的用户还需检查 `POKER_DEV_CONFIG` 是否指向旧文件。
- 生成样例和核对图鉴使用游戏包的模块入口，正式评测通过独立的 [JSON Lines 进程](../../content/benchmarks/poker-rogue/protocol.md#本地通信)通信。引擎算法修改、独立构建和打包见 [Poker 仓库](https://github.com/litzh/poker)。

## 1. 给每个模型准备独立的开发环境

仓库中的 `kit/` 是评测模板。打包时从锁定的游戏包读取规则章节、图鉴和策略进程通信文件，手册中的相对链接以组装后的任务 ZIP 为准。要直接阅读游戏规则，可查阅[独立玩家手册](https://github.com/litzh/poker/blob/6b7678c734b2508de19bc43e28fe3f11c87fb581/kit/RULES.md)。

以下评测方命令均从仓库根目录执行。给参测模型分配独立 ID 和目录，避免与本地示例共用额度。

```sh
MODEL=model-a
WORK="runs/agents/$MODEL"
npm run poker:serve -- --model "$MODEL" --workspace "$WORK"
```

服务只监听 `127.0.0.1`，自动选择端口。保持这个终端运行。命令会生成与网站任务包相同的文件，并单独写入仅限本次服务的 `.poker-dev.json`。终端会显示端口、配置文件位置和剩余额度。该命令可以复用已有的同版本任务目录，重启时只更新连接信息，不覆盖模型的 `submission/`。若原任务已改版，请使用新工作目录并保留原模型 ID。

1. 为每个参测模型指定**固定 ID**，使用小写字母、数字、连字符和点。另一个模型用另一个 ID、独立目录和服务进程。同一模型换策略名、换版本或重启时保持 ID 和计数库不变。
2. 只让编程智能体访问自己的工作目录和这个服务端口。把 [prompt.md](../../content/benchmarks/poker-rogue/prompt.md) 原文作为第一条消息。让它直接在该目录开发。引擎、计数库、评测器、基线、正式种子及其他模型文件留在评测方。
3. 尽量固定开发时长、工具、网络条件和人工反馈。记录模型版本、思考档位、用量和追加提示词。完成后收回 `submission/` 并冻结程序，按 Ctrl+C 停止该模型的服务。开发日志和连接文件留在本地。

**连接条件**　模型运行命令的环境须能访问评测机的本机回环端口。只上传附件给远程聊天窗口可以离线自测，无法直接访问本地引擎。若使用容器或远程编程环境，可由评测方安排受限的端口转发到工作区的回环地址，配置中的端口应与转发后的本地端口一致。不要将服务直接暴露到公网。服务只接受额度查询、开批次和策略回复，不接收可执行命令、脚本或任意引擎请求。开发策略由模型端工具在工作区运行。

**文件和权限**　开发额度由本机计数库记录。工作目录本身不提供系统隔离。请用编程工具的工作区权限、容器或独立账户限制文件访问，只允许开发客户端连接指定的本机服务。不要给模型整个仓库、引擎目录或计数库的读写权限，不要在开发会话中设置 `ENGINE_ROOT`。服务令牌只授权使用对应模型剩余的开发额度，停止服务后失效。

### 任务包的内容

运行 `npm run poker:kit` 生成 `runs/poker-rogue-task.zip` 并显示 SHA-256。手动发题时使用[原始提示词](../../content/benchmarks/poker-rogue/prompt.md)。通用包不含任何凭据。使用上面的 `--workspace` 时无需手动解压。若已独立分发 ZIP，也可省略 `--workspace` 启动服务，将终端所示的配置文件单独安全地放到任务根目录下，或让客户端通过 `POKER_DEV_CONFIG` 指向该文件。重启后记得更新该副本。

| 任务包文件 | 用途 |
| --- | --- |
| `prompt.md` | 统一任务、限制、交付清单 |
| `GUIDE.md`、[`RULES.md`](kit/RULES.md)、`rules/*.md` | 程序接口、规则索引，以及计分、关卡、经济、商店、效果牌和消耗品六篇详解 |
| `catalog.mjs`、`catalog/*.json` | 可离线查询的八类图鉴，共 335 条，覆盖本题固定模式的牌型、盲注、修饰、效果牌、消耗牌、优惠券、标签和卡包 |
| `examples/agent.json`、`examples/main.mjs` | 演示输入输出及预览的最小程序 |
| `check.mjs`、`process.mjs`、`fixtures/scenes.json` | 离线检查 11 次固定决策，覆盖选关、商店、卡包、背面牌等 |
| `test.mjs` | 连接本机开发服务，通过真实试跑收集统计和轨迹 |

图鉴包含玩家可知的静态规则。模型可以用这些数据编写计分或概率估算程序。需要运行时查表的模型在工作目录执行 `node catalog.mjs --copy ./submission`，交付时保留 `submission/catalog/`。图鉴和指南均可离线使用，不消耗额度。不要向参测者发送本地引擎、评测代码或数据生成器。

维护任务包时，用 `npm run poker:verify` 核对成品包内的图鉴 ID、数值、前置条件、目标范围、复制兼容性和底注基数。用 `node tools/poker-rogue/make-fixtures.mjs --check` 核对离线样例。自然语言效果与交互仍需按引擎行为复核。

### 模型如何试跑

以下命令由模型在自己的工作目录执行。前两条不扣额度。后两条是可选的两个批次，共使用 103 局。

```sh
node test.mjs --status
node check.mjs ./submission
node test.mjs ./submission --games 3
node test.mjs ./submission --games 100 --out dev-runs/batch-2
```

- 每个模型最多使用 **1,000 局**。每批可以请求 1 至 1,000 局，默认 3 局。服务按同一份固定开发序列逐批向后分配，不能指定种子或重赛。所有模型从第 1 局开始。开发组与正式对照组没有重叠，正式对照组的种子公开可复现。
- 开发额度计数保存在评测方的 `runs/poker-dev/quota-v1.sqlite`，请保留和备份。每批开跑前一次性扣除整批。非法动作、超时、中断和断线均不返还。超额请求整批拒绝，不扣余额。并发启动的同一模型进程共用计数库。单个服务正在跑批次时，只接受余额查询。
- 终端显示本批通关率、平均最高底注、各阶段到达率、失败首领分布和异常计数。默认输出在 `dev-runs/` 下的新目录，`report.json` 用于汇总，`games.jsonl` 按局追加，`traces/<局次>.jsonl` 记录玩家能看到的牌面、目标、资金、动作和得分变化。模型可据此修改策略。不同批次的局面不同，不能只按小批次胜率判断改进幅度。
- 试跑报告不含种子，不可当作网站成绩。异常时可能含策略自己的日志，禁止公开或随程序交付。正式比较只使用评测方重新运行的完整对照组。

## 2. 检查提交和运行环境

在评测方使用已被 Git 忽略的 `runs/evaluations/<实验ID>/` 保存提交副本和正式结果。每个实验单独命名。目录内应有以下内容。

- `agent.json` 只含 `name` 和 `command`。检查名称已脱敏，命令由程序名和分开的参数组成，例如 `{"name":"model-a-v1","command":["node","main.mjs"]}`。工作目录为提交目录。
- 完整源码、所需资源、测试、依赖清单或锁文件、`README.md`、`strategy.md`。按提交说明准备语言环境和预编译产物，Python 统一通过 uv 离线运行。
- 核实没有引擎依赖、固定种子答案、跨局文件、联网和外部模型调用。只运行评测方保留的检查工具，不执行对方改过的检查器。

**先审查，再运行。** 直接调用 `poker:check`、模型端的 `test.mjs` 以及评测方的 `smoke`、`dev` 模式均会在本机执行策略，只可用于可信程序。请使用控制台接收和试跑其他模型的提交。控制台、`bench publish` 自动复测、手工 `paired` 及回放补采都通过同一套 Docker 隔离执行参测策略。

检查提交后，在原来的评测方终端保存一份独立副本。每次将 `v1` 换成新的实验版本。

```sh
RUN="runs/evaluations/${MODEL}-v1"
AGENT="$RUN/submission"
mkdir -p runs/evaluations
mkdir "$RUN" && cp -R "$WORK/submission" "$AGENT"
```

手动正式对照会在容器内先执行协议检查。若要先熟悉流程，可用 `AGENT=tools/poker-rogue/kit/examples`，另设一个新的 `RUN` 目录保存演练结果。

## 3. 统一跑正式对照

确认 Docker 正在运行，并已执行 `docker pull node:24-slim`。在同一个评测方终端执行以下命令，正式结果保存在模型工作区外。

```sh
npm run poker -- --agent "$AGENT" --mode paired --workers 2 --out "$RUN/paired"
```

开发额度用完也能运行正式对照。正式运行不需要启动开发服务。每次 `--out` 指向新目录，避免覆盖旧记录。所有模型使用同一台机器、同一引擎版本和相同并发数，避免同时跑多组。程序若使用随机数，建议记录并固定策略自身随机源。

| 评测方模式 | 默认局数 | 额度及用途 | 产物 |
| --- | ---: | --- | --- |
| `paired` | 1,000 | 单独的正式组，与两种基线使用相同公开种子及顺序 | `report.json` 和通过校验的 `results.json` |
| `smoke` | 3 | 可选，扣对应模型开发额度，检查启动与通信 | `report.json` |
| `dev` | 100 | 可选，扣对应模型开发额度，检查稳定性和耗时 | `report.json` |

评测方如需代跑开发对局，使用 `npm run poker -- --agent "$AGENT" --model "$MODEL" --mode dev --games 10 --out "$RUN/dev"`。这和模型端的 `test.mjs` 共享额度和进度，代跑的原始报告含种子，请勿发给模型。两种开发模式均要求传 `--model`。完整参数见 `npm run poker -- --help`。正式对照不允许修改局数和时间预算。冻结程序版本后跑一次完整对照，保留原始记录。修复策略后另开实验，避免择优替换失败局。

每局重置为红色牌组、白色难度、全解锁、玩家视角，关闭作弊、模拟、持久化和无尽模式。每局独立启动策略进程。程序只收到玩家观察、合并后的合法动作和所请求的预览。评测器代为操作引擎。首步含进程启动限 5 秒，随后每步 1 秒，预览和通信计入本步。每步最多 4 批、每批 1,000 手。每局限 60 秒和 10,000 步。

### 如何处理异常

- `report.json` 记录局数、计时、状态分布、逐局数据和前 10 条异常诊断。可能含 stderr、内部信息或路径，始终保留在本地。
- 全部为 `win` 或 `loss` 时进程返回 0。出现异常会返回非零。超时、非法动作、步数超限、策略异常退出或协议错误仍占用该局，计入总尝试数。完整对照组会保留这些结果。可按 `diagnostics` 中的阶段和步数排查。
- 遇到 `engine_error`、`client_error` 或校验失败时，不生成可导入文件。先排查评测环境，保留原报告，修复后换新目录完整复跑。
- 通关率优先，同分比较正常完成局的平均最高底注。详见[评测口径](../../content/benchmarks/poker-rogue/README.md)和[引擎接口与成绩结构](../../content/benchmarks/poker-rogue/protocol.md)。

## 4. 导入并比较

**只在本机查看**时，运行 `npm run dev`，打开终端给出的地址。进入「Poker Rogue → 导入策略成绩」，选择 `$RUN/paired/results.json`，填写可区分模型和版本的实验名称，点击「导入并对比」。可以逐个添加模型。网站校验 1,000 局的字段、版本和种子顺序，重新计算成绩与到达率。结果保存在当前浏览器的本地数据库，可在「我的试验」管理。更换浏览器或站点地址后可从保留的文件重新导入。

**需要纳入仓库展示时**，先在 `content/models/` 确认模型已注册。创建 `content/benchmarks/poker-rogue/runs/<实验ID>/`，放入经检查的 `results.json` 和 `run.yaml`。实验 ID 用小写字母或数字，可用连字符、点分隔，避开 `greedy`、`random`。示例中的模型 ID 和日期应换成实际值。

```yaml
model: model-a
date: 2026-12-18
usage:
  development_games: 474
```

把 `usage.development_games` 换成冻结程序时累计消耗的开发局数，取提交前最后一份开发报告 `report.json` 中的 `quota.used`，或在冻结时查询开发服务的额度。它包括已扣额度的中断批次，范围为 0 至 1,000。没有记录时省略该字段，明确未使用时填写 0。该数值只用于比较开发投入，不参与正式排名。

可选 `tool`、`effort`、`usage`、`execution`、`additional_prompts` 的格式见[仓库说明](../../README.md#给作品补充用量与评价)。经脱敏的 `strategy.md`、`review.md` 可以一并放入展示目录。检查策略名、补充提示词、评价和代码示例中是否有个人信息、本机路径、凭据或第三方游戏品牌。模型提交源码、连接文件、计数库、原始评测日志和存档只保留在本地。运行 `npm run check && npm test && npm run build` 验证。以上步骤不会自动提交或发布。

模型成绩包含逐局统计和到达率。维护者可运行 `node tools/poker-rogue/make-fixtures.mjs --check` 核对自测样例。原有 `export.py` 在不传 `--run` 时仍用于重新采集两种基线及回放。

## 5. 制作模型与贪心策略的同种子回放

控制台和 `bench publish` 自动复测会从原始对局中选取动作并导出回放，可以跳过本节。手工 `paired` 命令只保留逐局统计。挑选通关、最高单手或不同结果的种子后，用冻结程序在 Docker 内复跑它们。这一步不写入正式成绩，也不占用开发额度。手工导出时，实验目录名须与网站实验 ID 一致，或向 `export.py` 传入 `--strategy-id <实验ID>`。仓库仅收录模型的公开成绩和精选回放。

```sh
RUN="runs/evaluations/deepseek-v4.1-flash-1214-high-dsh"
node tools/poker-rogue/capture.mjs --run "$RUN" TEST12GU TEST127P TEST12Q8 TEST128M
uv run --no-project tools/poker-rogue/export.py --run "$RUN" --seeds TEST12GU TEST127P TEST12Q8 TEST128M
```

第一条程序命令只在复跑统计与原记录逐字段相符时保存动作，已有动作保留在本地 `$RUN/actions/`。不要公开动作文件。若统计不符，保留原成绩，检查程序、运行环境及随机抽样。即使所有统计相符，也无法据此推断原局的每个决策都相同。

第二条程序命令用已保存动作还原模型对局，同时用相同种子运行贪心策略，逐步导出玩家可见信息。输出到网站实验目录下的 `replays/<种子>.json`。加 `--check` 可核对已有回放。构建时会再次对照两方的正式逐局成绩，校验步数、得分和资金变化。只提供成绩的实验可省略回放目录。

回放从游戏包图鉴读取牌的简中译名，只导出可见牌名，背面牌保留为 `?`。`jokers` 和 `consumables` 记录动作前的牌，页面用下一步库存展示变化。只有引擎确认使用消耗牌后，才写入 `used`，记录牌名、类别、来源和效果。开包即用计一次，购买入库、出售和其他牌触发的升级不计。每侧的「使用记录」都能跳到对应步骤。统计范围仅限所选回放。

悬停或点按牌面可查看说明。`jokerEffects` 仅包含本组出现过的可见小丑牌，效果取自任务包图鉴。`jokerHints` 补充该牌位的版本、失效状态和已知的累计数值。`handModifiers` 按手牌顺序记录操作前的增强、版本、蜡封、永久筹码和失效状态，暗牌对应位置必须为空。消耗牌在本步赋予的增强或蜡封另记入 `used.applied`，只更新选中的明牌，即使开包后手牌立即收起也能看到效果。
