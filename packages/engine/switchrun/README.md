# SwitchRun 通用求解器

游戏规则 0.2.1，对抗协议 `switchrun-league-1`。使用 Node.js 24，在仓库根目录运行 `npm ci --ignore-scripts`。单次对抗会固定所选程序与地图，逐一配对，分别统计公开图与保密图的成绩。

## 向模型发题

组织者从仓库根目录启动本机服务，保持此终端开启。

```sh
npm run switchrun:serve
```

只向模型开放生成的 `runs/switchrun/dev/`，将 [TASK.md](kit/TASK.md) 作为任务。若需多个工作区，用 `--workspace` 指定独立空目录，例如 `npm run switchrun:serve -- --workspace /tmp/switchrun-trial --model trial`。组织者需要自行设置 Agent 的目录访问权限。不要提供仓库、网页实现、裁判源码、对手程序或保密库。程序的输入只有当前地图与时限，参测者通过[规则](kit/RULES.md)自行实现模拟。

服务只监听 127.0.0.1，会在任务目录写入 `.switchrun-dev.json`，每次启动都轮换凭据。服务只列出公开图、接收整段操作和返回该次复验记录。模型在任务目录运行以下命令。

```sh
node test.ts --status
node check.ts examples/solver.ts
node test.ts examples/solver.ts --map practice-1
```

空模板应显示未解。完成 [TypeScript 接口](kit/API.md) 后，用 `node check.ts submission/solver.ts` 离线检查，用 `node test.ts submission/solver.ts` 试跑全部公开图。每次试跑在 `dev-runs/` 下新建目录，包含地图、报告和自己的轨迹。可在网页「公开地图」导入 `traces/<id>.json` 查看。试跑次数不限。开发耗时、算力和调用量由参测者根据会话日志记录。

网站的求解器包与 `npm run switchrun:kit -- --out runs/switchrun/task.zip` 内容相同，不带凭据。可直接解压做离线检查。需要联机试跑时，在同一台机器用 `--workspace` 指向解压目录启动服务，勿分发连接文件。

## 开发和验收保密地图

### 准备候选地图

**AI 制图**　从「开发地图」下载制图包，也可以在仓库根目录运行 `npm run switchrun -- designer-kit` 生成 `runs/switchrun/designer.zip`。将包解压到独立目录，只向制图者开放。包内有官方模拟器、三个内置基准、[制图任务](designer/TASK.md)、[SDK 文档](designer/SDK.md)和游戏规则。勿与求解器包或组织者目录混用。制图者使用 Node.js 24 在解压目录中运行以下命令。

```sh
node example.ts
node calibrate.ts example
# 按 SDK.md 在 submission/<id>/ 生成 map.json 和 solution.json 后运行
node calibrate.ts submission
```

每批建议交付 3 张核心难点不同的原创图，每张争取让 3 个内置基准中至少 2 个未解或超时。程序异常和无效操作不计入此目标。检查是否能绕过关键机关，并尽可能缩短作者路线。将 `submission/` 交给组织者，每张图的编号目录只放两个 JSON 文件，各不超过 128 KiB，编号规则见下文。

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

工具先复验所有证明，检查公开库、现有保密库和同批候选图中的重复编号或布局，再用选定的求解器校准。使用 `--solvers all` 可加测组织者的保密求解器。仅用 `--solvers private` 时不判断三个内置基准的难度目标。只执行已审查的程序，容器使用条件见下文。

- 在本地 `review.json` 中对照真实编号和匿名编号，查看作者帧数、资源、提醒及难度目标。数量和难度仅供选图参考。`report.json` 保存验收时的地图、证明和对局，两个文件及终端摘要均只留在本机。
- 在「开发地图 → 验收入库」中导入同一批次的 `results.json` 查看脱敏的逐图结果。匿名编号只在当前批次有效，网页无法认证文件来源。

确认收录后执行对应的入库命令。默认收录整批，加上 `--id` 和真实地图编号可只收一张。自定义保密库时，验收与入库两步使用相同的 `--root`。

```sh
npm run switchrun -- admit --from runs/switchrun/review-01 --confirm
npm run switchrun -- admit --from runs/switchrun/review-02 --id tower-01 --confirm
```

入库使用本地验收快照，复核文件摘要、证明和当前地图库，拒绝覆盖。更改提交内容后请使用新目录重新验收。正式对抗前固定测试图集，保密图和作者解法均不进入求解器开发目录或静态网站。

## 维护地图和求解器

| 类型 | 公开库 | 保密库 |
| --- | --- | --- |
| 地图 | `content/benchmarks/switchrun/practice/<id>/` | `runs/switchrun/private/maps/<id>/` |
| 求解器 | `content/benchmarks/switchrun/solvers/<id>.ts` | `runs/switchrun/private/solvers/<id>.ts` |

公开编号以小写字母或数字开头，其余可用小写字母、数字和短横线，最多 64 字符。保留 `map-数字` 和 `solver-数字` 作为匿名编号。请给同类条目使用不同的编号。公开库还包含四张内置练习图、两张历史示例图和 [benchmarks](benchmarks/) 下的三份内置对照。仅这三份程序可调用组织者模拟器。建议用多种独立提交校准难度。

若要单独检查地图或定位证明失败的帧，可直接运行以下命令。对抗前会复验通关证明，移除自报帧数，拒绝与公开图或同批地图布局重复的保密图。布局检查会忽略地图名、空白边距、左右镜像、通道配色和移动周期，仍需人工检查其他近似变体。

```sh
npm run switchrun -- validate map.json --preview layout.svg
npm run switchrun -- verify map.json solution.json --trace frames.json --preview path.svg
```

公开库随 Git 分发。保密资料放在被忽略的 `runs/` 或外部目录，用 `--root` 指定含 `maps/` 与 `solvers/` 的保密库。参与评测的程序不得接触组织者工作目录。整理地图时可用公开基准观察区分度，正式比较前固定留出图，避免按参赛结果事后筛题。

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

`--maps` 和 `--solvers` 均接受 `public`、`private`、`all`。每次指定新目录，缺少所选库、证明无效或程序源码重复会阻止开赛。正式结果按通关数优先、平均速度分次之，参见[评测口径](../../../content/benchmarks/switchrun/README.md)。

- `results.json` 仅含协议、运行模式、时限、公开标识、匿名编号、对局状态、耗时和得分。导入网页「对抗成绩」查看。网页会复核结构并重算分组排名，无法认证来源。保密编号只在本批次有效。
- `report.json` 含真实编号、地图、作者证明、提交摘要和通过复验的按键，保留在组织者本机。开发试跑的同名报告格式不同。

## 收录正式提交

同一份程序在两组地图上各测一次。用 `--solver` 单独复测，选择 `--maps all`。先核对组织者报告里的源码摘要和每局判定，再参照 [DeepSeek 的提交目录](../../../content/benchmarks/switchrun/runs/deepseek-v4.1-flash-1214-high-dsh/) 建立 `content/benchmarks/switchrun/runs/<提交编号>/`。

- `run.yaml` 记录已登记的模型、日期、工具、思考档位与开发用量。开发耗时和逐图求解耗时分开记录。
- `results.json` 使用该次对抗输出的脱敏文件，只含一个具名参评程序。保密图只展示匿名编号、判定、耗时和得分。
- 可选的 `review.md` 用于撰写可公开的解法分析。请把程序、原始报告、作者解法和内部核验笔记保存在组织者目录。

运行 `npm run build` 后，网页按逐局结果重新统计两组成绩。多份提交可分别查看。不同批次的匿名编号无法证明使用了同一张图。

「公开基准」使用单独的 `content/benchmarks/switchrun/results.json`。更新时重跑第一条对抗命令，复制该批次的脱敏文件。这里只接受已登记的公开图和公开求解器。构建时不会执行提交。旧单图记录保留在 `content/benchmarks/switchrun/archive/`。
