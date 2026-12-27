# Switch · Run 通用求解器

[Switch（开关）](https://github.com/litzh/switch)是独立游戏项目。Run 是支持跳跃的横版玩法，包含单人闯关和 [Arena 双人竞速](duel/README.md)。LLMBench 沿用已发布的 `switchrun` 评测编号、命令和历史文件格式。v1 题库摘要包含[任务原文](kit/TASK.md)，因此该文件保留发布时的 SwitchRun 名称。

游戏规则、模拟器、内置关卡和 AI、回放、SDK 以及 Runner 由 [Switch 仓库](https://github.com/litzh/switch) 维护。网页直接嵌入游戏组件。本包管理评测集、任务说明、计分、脱敏与隔离执行。评测调用 `switch/run/runner`，通过 [Docker 执行器](runner.ts) 提供独立进程。单人复测与制图校准调用 `runBatch`，双人评测调用 `runTournament`。控制台负责会话、任务排队和成绩管理。

本目录中的 `kit/` 和 `designer/` 存放发题模板。模板内的相对链接指向组装后的离线包。查看源码时，可直接打开 Switch 的[玩法规则](https://github.com/litzh/switch/blob/a19bb6e0627d3f7b299f7c3c42fac0d1bd2add20/src/run/kit/RULES.md)和[制图 SDK](https://github.com/litzh/switch/blob/a19bb6e0627d3f7b299f7c3c42fac0d1bd2add20/src/run/designer/SDK.md)。

评测集 v1 使用游戏规则 0.1.0 和对抗协议 `switchrun-league-1`。使用 Node.js 24，在仓库根目录运行 `npm ci --ignore-scripts` 和 `npm run build:switch`。单次对抗会固定所选程序与地图，逐一配对，分别统计公开图与保密图的成绩。

公开库共 15 张图，分层见[评测说明](../../content/benchmarks/switchrun/README.md)。新增的 5 张图各有可复验的作者解。以下列出复验时要观察的行为，其他合法路线同样有效。

| 地图 | 主要检查项 |
| --- | --- |
| 针眼峡谷 `needle` | 低顶尖刺与长跳交替，起跳时机和松开跳跃的时机都影响通关 |
| 错拍天梯 `phase-lock` | 在横移和升降平台间换乘，覆盖 60、120、180、240 帧周期和等待时机 |
| 星弦回旋 `rebound` | 弹簧和踩怪连续反弹，期间在空中换向 |
| 双子沉井 `twin-well` | 同帧多色触发、同色去重、脚下变色砖消失 |
| 三色回廊 `hub` | 多次通过同一区域，在不同开关状态下折返和切换路线 |

## 向模型发题

以下是手动发题步骤。使用[统一控制台](../../packages/local/README.md)时可跳过这部分。

组织者从仓库根目录启动本机服务，保持此终端开启。重新评测请使用新会话和空工作区，避免带入旧版的试跑轨迹或补测题面。如果已用过默认目录，可运行 `npm run switchrun:serve -- --workspace runs/switchrun/dev-201`，只向模型开放该目录。

```sh
npm run switchrun:serve
```

默认生成 `runs/switchrun/dev/`。请将 [TASK.md](kit/TASK.md) 作为任务，或复制下方提示词。组织者需要自行设置 Agent 的目录访问权限。不要提供仓库、网页实现、裁判源码、对手程序或保密库。程序的输入只有当前地图与时限，参测者通过任务包中的 `RULES.md`自行实现模拟。

> 请阅读 TASK.md、RULES.md 和 API.md，在当前任务目录独立实现 Switch · Run 通用求解器，只提交 submission/solver.ts。每图限时 30 秒。15 张公开图用于调试，冻结提交后还会在未公开的保密图上独立复测。重点提高未见地图的通关数，同等通关数再优化速度分。禁止按图特判或预存路线。仅通过提供的测试客户端试跑，公开图全通后也请检查陌生布局和机关组合。交付前用最终版本跑完全部公开图，报告通用策略、实测结果、失败原因、泛化风险和可核实的资源用量。

服务只监听 127.0.0.1，会在任务目录写入 `.switchrun-dev.json`，每次启动都轮换凭据，正常退出时清理本次凭据。服务默认只列出公开图，接收整段操作并返回该次复验记录。模型在任务目录运行以下命令。

```sh
node test.ts --status
node check.ts examples/solver.ts
node test.ts examples/solver.ts --map practice-1
```

空模板应显示未解。完成 [TypeScript 接口](kit/API.md) 后，用 `node check.ts submission/solver.ts` 离线检查，用 `node test.ts submission/solver.ts` 试跑全部公开图。每次试跑在 `dev-runs/` 下新建目录，包含地图、报告和自己的轨迹。可在网页「公开地图」导入 `traces/<id>.json` 查看。试跑次数不限。开发耗时、算力和调用量由参测者根据会话日志记录。

本机排错时，给 `check.ts` 或 `test.ts` 加上 `--debug`。每图最多向标准错误输出最后 2 KiB 日志，不写入报告。日志与返回值合计最多 64 KiB。运行环境启动上限为 15 秒，V8 老生代上限为 768 MiB。发送地图后开始计算 30 秒求解时间，包含加载提交、求解和返回结果。

运行 `npm run switchrun:kit -- --out runs/switchrun/task.zip` 可生成不带凭据的求解器包。可直接解压做离线检查。需要联机试跑时，在同一台机器用 `--workspace` 指向解压目录启动服务，勿分发连接文件。仓库内的工作区放在 `runs/` 下，或在仓库外使用独立目录。服务逐字节核对工具包文件。遇到版本不一致时，请另选空目录启动服务，再迁移自己的 `submission/solver.ts`，保留旧工作区用于追溯。

## 赛后补测

组织者本地使用两个独立目录。v1 正式评测从 `runs/switchrun/private/maps/` 读取 12 张保密图。另有 3 张地图存入 `runs/switchrun/supplement/maps/`，仅用于补测。这两个工作目录均由 Git 忽略，正式库另有按版本保存的仓库归档。默认开发服务只提供 15 张公开图。

先冻结正式提交和成绩。若要观察模型能否利用补测图改进通用策略，可在同一工作区重启服务。假设补测库中有 `maps/tower-01/`，在仓库根目录运行以下命令。

```sh
npm run switchrun:serve -- --workspace runs/switchrun/dev-02 --extra-maps tower-01
```

单图使用补测库的实际目录名。服务仅载入选中的补测图，复验作者证明后，以 `extra-1` 代替原编号和名称。模型看不到作者按键和参考帧数。客户端沿用原命令，在任务目录执行。

```sh
node test.ts --status
node test.ts submission/solver.ts --map extra-1
node test.ts submission/solver.ts
```

最后一条命令会试跑全部公开图和本次开放的补测图。试跑仅保存到工作区的 `dev-runs/`。要验证泛化能力，先冻结优化版，再由组织者在独立目录对未开放的地图复测，分别统计已见图和未见图，保留原正式成绩。

**追加全部补测图**时，把单图编号换成 `--extra-maps private`。此处保留旧命令的写法，范围为补测库，按目录名排序后依次分配 `extra-1`、`extra-2` 等编号。编号仅在本次服务内有效。若单张地图的目录名恰为 `private`，用 `--extra-maps id:private`。

开发服务的 `--root` 可以指定其他独立补测库。若指定默认正式库或与其重叠的路径，服务会拒绝启动。补测库缺失时也不会回退到正式库。组织者要在补测图上单独运行冻结程序，可在 `npm run switchrun:match --` 后添加 `--maps private --root runs/switchrun/supplement`，另行指定程序和输出目录，结果不收录为正式成绩。

客户端在本地筛选 `--map` 之前会取回整个可用图集。务必在启动服务时限制开放范围。省略 `--extra-maps` 重启可恢复只提供公开图，已保存的题面和轨迹仍然存在。需要新的盲测时请换用未接触过这些图的工作区和会话。

## 开发和验收保密地图

### 准备候选地图

**离线 AI 制图**　在仓库根目录运行 `npm run switchrun:designer-kit` 生成 `runs/switchrun/designer.zip`。将包解压到独立目录，只向制图者开放。包内有官方模拟器、三个内置求解器、[制图任务](designer/TASK.md)、SDK 文档 `SDK.md`和游戏规则。勿与求解器包或组织者目录混用。制图者使用 Node.js 24 在解压目录中运行以下命令。

```sh
node example.ts
node calibrate.ts example
# 按 SDK.md 在 submission/<id>/ 生成 map.json 和 solution.json 后运行
node calibrate.ts submission
```

可将以下提示词交给制图者。

> 阅读 TASK.md、RULES.md 和 SDK.md，在当前目录独立设计 3 张核心难点不同的原创地图。用 TypeScript 模拟并优化通关路线，每图争取让至少两个内置求解器未能通关。运行 node calibrate.ts submission 校准，提交 submission/ 下每张图的 map.json 和 solution.json，另附难点、作者通关帧数与校准成绩。

每批建议交付 3 张核心难点不同的原创图，每张争取让 3 个内置求解器中至少 2 个未解或超时。程序异常和无效操作不计入此目标。检查是否能绕过关键机关，并尽可能缩短作者路线。将 `submission/` 交给组织者，每张图的编号目录只放两个 JSON 文件，各不超过 128 KiB，编号规则见下文。

**手动制图**　在「开发地图 → 手动制图」新建空白地图。静态检查通过后点击「应用并试玩」。通关后点击「导出地图包」，也可以在「关卡文件」中导出。把 `switchrun-map.zip` 原样交给组织者。编辑器单独导出的地图草稿缺少解法，修改布局后需重新通关。

**浏览器试玩**　在编辑器中点「求解器试玩」即可启动三个内置求解器。已有地图可从「关卡文件」导入 JSON 或含通关证明的单图 ZIP，再点击「全部运行」或单独运行一项。文件由浏览器本地读取。每个求解器单独限时 30 秒，可随时停止。通关后可播放、逐帧检查或下载解法，选择白色与金色路线可同屏对比。导出地图包时使用当前主路线，双人对比时取白色路线。浏览器成绩仅供制图参考，正式验收以本地裁判复测为准。

### 组织者验收

在仓库根目录准备 `runs/switchrun/inbox/`，放入收到的目录或 ZIP。根据提交格式选择对应命令，每次使用新的输出目录。验收只运行候选图，不改变保密库。

```sh
# 批量目录
npm run switchrun -- review --input runs/switchrun/inbox/submission --solvers public --out runs/switchrun/review-01

# 单图 ZIP，也可以将 --input 指向只含两个 JSON 的单图目录
npm run switchrun -- review --input runs/switchrun/inbox/switchrun-map.zip --id tower-01 --solvers public --out runs/switchrun/review-02
```

单图 ZIP 最大 512 KiB，根目录只放 `map.json` 和 `solution.json`，每份最大 128 KiB。`review` 省略 `--id` 时使用不含扩展名的 ZIP 文件名或单图目录名。浏览器默认导出同名 ZIP，建议验收时为每张地图指定独立编号。批量目录直接使用子目录名。

工具先复验所有证明，检查公开库、现有保密库和同批候选图中的重复编号或布局，再用选定的求解器校准。使用 `--solvers all` 可加测组织者的保密求解器。仅用 `--solvers private` 时不判断三个内置求解器的难度目标。只执行已审查的程序，容器使用条件见下文。

- 在本地 `review.json` 中对照真实编号和匿名编号，查看作者通关帧数、资源、提醒及难度目标。数量和难度仅供选图参考。`report.json` 保存验收时的地图、证明和对局，两个文件及终端摘要均只留在本机。
- 在「开发地图 → 验收入库」中导入同一批次的 `results.json` 查看脱敏的逐图结果。匿名编号只在当前批次有效，网页无法认证文件来源。

确认收录后执行对应的入库命令。默认收录整批，加上 `--id` 和真实地图编号可只收一张。自定义保密库时，验收与入库两步使用相同的 `--root`。

```sh
npm run switchrun -- admit --from runs/switchrun/review-01 --confirm
npm run switchrun -- admit --from runs/switchrun/review-02 --id tower-01 --confirm
```

入库使用本地验收快照，复核文件摘要、证明和当前地图库，拒绝覆盖。更改提交内容后请使用新目录重新验收。正式对抗前固定测试图集，未开放的保密图和全部作者解法均不进入求解器开发目录。保密图和作者解法不得进入静态网站。

**入库中断时的恢复步骤**

1. `.admit/` 是入库锁和暂存区。确认原进程已结束，备份暂存区、验收目录和 `maps/`。不要删除活动锁。
2. 对照 `.admit/manifest.json` 中的进程号、验收路径和地图编号，逐张核实 `maps/` 与原验收快照。若中断发生在清单生成前，先确认没有未完成的入库。
3. 将暂存区移出保密库，使用原验收目录和 `admit --id` 逐张补齐未入库的地图。已入库的地图无需再次写入。

## 维护地图和求解器

| 类型 | 公开库 | 保密库 |
| --- | --- | --- |
| 地图 | `content/benchmarks/switchrun/practice/<id>/` | `runs/switchrun/private/maps/<id>/` |
| 求解器 | `content/benchmarks/switchrun/solvers/<id>.ts` | `runs/switchrun/private/solvers/<id>.ts` |

地图库目录名和公开求解器文件名（不含扩展名）以小写字母或数字开头，其余可用小写字母、数字和短横线，最多 64 字符。参评程序的 `--name` 最多 80 字符，以字母或数字开头，还可使用大写字母、点和下划线。保留 `map-数字` 和 `solver-数字` 作为匿名编号。请给同类条目使用不同的编号。公开库还包含四张内置练习图、两张历史示例图和 Switch 包提供的三份内置求解器。仅这三份程序可调用组织者模拟器。

若要单独检查地图或定位证明失败的帧，可直接运行以下命令。对抗前会复验通关证明，移除自报帧数，拒绝与公开图或同批地图布局重复的保密图。布局检查会忽略地图名、空白边距、左右镜像、通道整体换色和移动周期，保留运动轴以及开关和砖块的对应关系。仍需人工检查其他近似变体。

```sh
npm run switchrun -- validate map.json --preview layout.svg
npm run switchrun -- verify map.json solution.json --trace frames.json --preview path.svg
```

本机工作库放在被忽略的 `runs/` 或外部目录，可用 `--root` 指定。仓库的 [Switch · Run 归档](../../archive/switchrun/) 保存历次正式提交的冻结源码，以及按评测集版本存放的保密图和作者证明。整理地图时可用公开基准观察区分度，正式比较前固定留出图，避免按参赛结果事后筛题。

**保密范围是单次独立测试。** 仓库读者可以看到归档。开发时仅向参测模型开放独立任务目录和本机开发服务，隔离仓库、其他工作区及外网访问。开发服务拒绝从正式库或归档目录载入补测图。网站和任务包不分发归档。新检出仓库可在正式对抗命令中指定 `--root archive/switchrun/private/v1` 直接读取 v1 快照，保留默认本机库供日常维护。

## 运行对抗

无需启动开发服务。把每份提交冻结为单个 `solver.ts`，每图启动新进程，限时 30 秒。只在本机执行已审查的可信代码。进程权限和导入检查不能提供完整安全隔离。如需容器运行，预先准备 `node:24-slim` 并在命令后加 `--docker`，容器使用只读挂载、禁网、1 核和 1 GiB 限制。容器启动失败会中止批次。

```sh
# 默认运行公开程序与公开图
npm run switchrun:match -- --out runs/switchrun/public-01

# 单独复验一份提交，对外显示编号 challenger
npm run switchrun:match -- --maps private --solver runs/switchrun/dev/submission/solver.ts --name challenger --out runs/switchrun/check-01

# 保密图对阵两组程序，显式指定 --solvers 后可再追加 --solver
npm run switchrun:match -- --maps private --solvers all --out runs/switchrun/private-01

# 两组图与两组程序全部配对
npm run switchrun:match -- --maps all --solvers all --out runs/switchrun/combined-01
```

`--maps` 和 `--solvers` 均接受 `public`、`private`、`all`。每次指定新目录，缺少所选库、证明无效或程序源码重复会阻止开赛。正式结果按通关数优先、平均速度分次之，参见[评测口径](../../content/benchmarks/switchrun/README.md)。

- `results.json` 仅含协议、运行模式、时限、公开标识、匿名编号、对局状态、耗时和得分。进入「正式提交」点击「导入对抗成绩」查看。网页会复核结构并重算分组排名，无法认证来源。保密编号只在本批次有效。
- 单独指定 `--solver` 且省略 `--solvers` 时，若有公开图通关，裁判会额外生成 `replays.json`。它按公开图编号保存该求解器的规则版本、地图标识和压缩按键序列。多程序对抗和保密图验收不生成此文件。
- `report.json` 含真实编号、地图、作者证明、提交摘要和通过复验的按键，保留在组织者本机。开发试跑的同名报告格式不同。
- 验收与对抗输出均不得与 `maps/`、`solvers/`、`.admit/` 重叠。保密库和输出目录也应放在求解器工作区外。若运行环境启动或清理失败，整批中止。已完成的对局留在本机 `partial.jsonl` 中供排错，请勿发布。排除故障后用新目录重新运行。

## 收录正式提交

正式复测前核对本地冻结快照中的地图、作者证明和顺序，确保 12 张保密图未向参评者开放。v1 的 `--maps all` 合计 27 张，补测图不参与。同一份程序在两组地图上各测一次。使用控制台时，在「如何测试 → 组织者工具」选择「正式复测」，填写冻结会话编号。手动发题时单独指定 `--solver`，省略 `--solvers`。

```sh
npm run switchrun:match -- --maps all --solver runs/switchrun/dev/submission/solver.ts --name challenger --out runs/switchrun/round-01
```

先核对组织者报告里的源码摘要、地图及每局判定，再建立 `content/benchmarks/switchrun/runs/<提交编号>/`。

- `run.yaml` 必填已登记的 `model`、日期 `date`（YYYY-MM-DD）和评测集 `map_set: v1`。可选 `tool`、`effort` 和 `usage`，用 `usage.elapsed_seconds` 记录开发耗时。逐图求解耗时由裁判单独记录。
- `results.json` 使用该次对抗输出的脱敏文件，只含一个具名参评程序。保密图只展示匿名编号、判定、耗时和得分。
- 要展示解法，将同一批次的 `replays.json` 放在 `results.json` 旁。文件可只保留部分通关公开图。构建时逐条校验评测集、当前地图、规则版本、通关状态和速度分，再将复验后的按键按图发布。地图更新或下线后，需要移除对应的过期回放。没有回放的提交仍能正常展示成绩。
- 可选的 `review.md` 用于撰写可公开的解法分析。完整报告和内部核验笔记只留在本机。

每次收录成绩后，用同一轮的 `report.json` 和冻结程序归档。默认使用 `--name` 指定的参评编号作为提交目录名。两者不同时，追加 `--id <提交编号>`。

```sh
npm run switchrun -- archive --from runs/switchrun/round-01 --solver runs/switchrun/dev/submission/solver.ts
```

命令核对报告中的源码摘要和已收录的脱敏成绩，再将 `solver.ts` 与 `solver.sha256` 写到 `archive/switchrun/<提交编号>/`，拒绝覆盖。把该目录和成绩一起纳入 Git。`npm test` 检查每份正式提交的归档是否齐全、源码摘要是否一致，并复验每个版本归档的地图和作者证明。更换评测集复测同一份冻结程序时，核对报告与原归档的源码摘要，保留原归档。

[评测集清单](../../content/benchmarks/switchrun/map-sets.json) 按版本保存公开图编号及其 `mapId` 和保密图数量。构建时会核对公开图编号集合和保密图数量。只有当前目录中编号与 `mapId` 都相同的公开图才提供试玩链接。保密图身份、顺序和公开图实际内容仍须通过本地报告核实，匿名编号不能证明跨批使用了同一张图。

变更评测地图后，追加一个新版本并保留原版本。在 `archive/switchrun/private/<版本>/` 保存完整的 `maps/` 和对应的 `SHA256SUMS`。将被替换的正式成绩和公开回放保存在 `content/benchmarks/switchrun/archive/<版本>/`。可用下列命令从当前公开库生成 `public` 字段，另行填写 `privateCount`，切勿加入保密图编号或布局。

```sh
node --input-type=module -e "import { developmentDeck } from '@llmbench/switchrun/development'; console.log(JSON.stringify(Object.fromEntries(developmentDeck().map(m => [m.id, m.author.mapId])), null, 2))"
```

运行 `npm run build` 后，网页按逐局结果重新统计两组成绩。在「正式提交」点击「解法回放」或逐图成绩的播放按钮。选择「同屏对比」可对比同一公开图的其他正式提交，也可在浏览器中试跑内置求解器。两条路线分别模拟，机关按白色路线显示。导出成绩只下载脱敏的 `results.json`。

## 更新内置基准

「求解器对比」单独展示定向冲刺、距离束搜和多路探索的成绩。这三个程序可调用官方模拟器，用于校准地图难度。更新前确认公开求解器库只含这三个程序，使用与正式提交相同的评测集。

```sh
npm run switchrun:match -- --root archive/switchrun/private/v1 --maps all --solvers public --out runs/switchrun/baselines-01
```

核对本机报告中的程序、地图及顺序。将该批次的脱敏 `results.json` 复制到 `content/benchmarks/switchrun/`，在同目录的 `baselines.yaml` 填写 `map_set: v1`。构建会检查三个内置求解器的编号、公开图清单、保密图数量和匿名编号，不执行程序。缺少 `baselines.yaml` 时，仅允许已登记的公开地图和公开求解器。
