# SwitchRun 0.2.1

这是一个确定性平台跳跃评测环境，制图者和解题者均可自由编程模拟，最终只需提交地图与按键，或单独提交按键。网站、任务包、命令行共用 TypeScript 引擎。使用 Node.js 24 或更高版本。下文命令均从仓库根目录执行。

运行 `npm run dev` 可打开 [网页演示](http://127.0.0.1:4321/llmbench/switchrun/)。[第一关双路线对比](http://127.0.0.1:4321/llmbench/switchrun/?compare=1&play=1) 同时展示 362 帧和 284 帧两种走法。[第二关自动回放](http://127.0.0.1:4321/llmbench/switchrun/?level=2&play=1) 展示反复触发同一个开关。

## 网页操作

- 「地图编辑器」支持拖动、矩形填充、选区复制粘贴、撤销和重做。缩小画布会保留左下角，裁去上方和右侧。可在浏览器存一份未完成的本地草稿。通过强制检查后即可试玩和导出，编辑时原成绩会清除。
- 「手动挑战」用左右键移动，A 或空格跳跃，B 或 Shift 加速，R 重新开始。成功后可查看或下载刚才的操作，个人最佳回放按地图保存在当前浏览器。
- 「关卡文件」分别导入地图和解法。题面时间来自地图，组织者应使用下文的独立命令验证。网页下载地图时，只有经过本地回放验证的当前主解法才会写入参考帧数。
- 「同屏对比」可载入另一份解法。两名角色按同一时钟独立模拟，先完成的角色停在终点。场景机关显示主路线状态，「帧分析」显示各自的坐标、速度、机关状态，可输入帧号或按主路线的关键事件跳转。

## 发题和验题

0.2.1 统一了移动平台和踩怪反弹的挤压判定。旧版 0.2 地图可继续导入，旧参考成绩会清除。复测时，将旧解法的 `moves` 数组单独保存为 JSON，使用下方 `publish-map` 重新验算并生成绑定新版本的解法。新旧版的地图 ID 不同。

运行以下命令可生成一套独立的出题任务包。把 `runs/switchrun/creator/` 单独交给出题者。对方读 `TASK.md` 后，在包内的 `submission/` 交付 `map.json` 和 `solution.json`。

```sh
npm run switchrun -- kit creator
```

以下示例依次检查地图、出题者回放和正式题包。验题时只取提交的 JSON，用仓库内的裁判执行。静态检查能识别错误和质量警告，地图必须通过动态验题才能正式发布。CLI 的发布操作只写本地文件。

```sh
A=runs/switchrun/creator/submission
npm run switchrun -- validate "$A/map.json" --preview runs/switchrun/preview.svg
npm run switchrun -- verify "$A/map.json" "$A/solution.json"
npm run switchrun -- publish-map "$A/map.json" "$A/solution.json"
npm run switchrun -- kit solver runs/switchrun/published/public/map.json
```

- `publish-map` 会从出生点重放，忽略作者自报的成绩。规范化的地图写入 `runs/switchrun/published/public/map.json`，绑定地图和版本的解法单独写入 `runs/switchrun/published/private/solution.json`。
- `kit solver` 在组织者机器上重新验题。默认从发布目录的 `private` 中读取证明。对其他位置的地图可显式加 `--solution 作者解法.json`。缺少有效的通关证明时不会发包。
- `publish-map` 和 `kit solver` 分别接受 `--mode hidden`（默认）和 `--mode public`。隐藏模式完全省略 `referenceFrames`，公开模式写入经复验的作者帧数。发包时必须显式指定 `--mode public` 才会提供参考成绩，即使输入地图中已有该字段。两种模式的地图标识、物理与计分都相同。
- 只将一个解题包目录提供给解题者。该目录仅含题面地图、任务说明、SDK、验题工具与空提交目录。不要向解题者开放仓库、出题者工作区、私有解法、轨迹或验题日志。
- 生成目录默认位于 `runs/switchrun/`。使用 `--out 新目录` 可以指定其他输出位置。目录必须不存在，避免覆盖文件或带入此前的解法。所有生成的任务包都可以离开仓库直接运行，无需安装依赖。

要做对照测试，可以用同一份已发布的地图另生成公开赛道的解题包。两个会话独立运行，使用相同预算，成绩分开统计。

```sh
npm run switchrun -- kit solver runs/switchrun/published/public/map.json --mode public --out runs/switchrun/solver-public
```

拿到答题者交付的 `solution.json` 后，用原始公开地图独立验题。

```sh
npm run switchrun -- verify runs/switchrun/published/public/map.json runs/switchrun/solver/submission/solution.json --trace runs/switchrun/frames.json --preview runs/switchrun/route.svg
```

`validate` 和 `verify` 输出 JSON。错误返回非零退出码。加 `--trace` 可导出逐帧状态，`--preview` 可导出 SVG。给每次导出使用一个新文件名。原始命令 `node packages/engine/switchrun/verify.ts map.json solution.json` 仍可用。

## 规则与 SDK

- [地图、成本、物理参数和操作规则](kit/RULES.md)
- [制图、模拟、搜索分支与回放接口](kit/SDK.md)
- [出题任务](kit/creator.md) 与 [解题任务](kit/solver.md)
- [网页演示地图](levels.ts) 与 [演示解法](solutions.ts)

| 内置关卡 | 参考帧数 | 观察重点 |
| --- | ---: | --- |
| 落日山谷 | 362 | 踏上红桥，切蓝砖开路，再用另一枚红开关恢复高处平台 |
| 折返峡谷 | 554 | 第 82 帧打开红色跳板，第 199 帧碰蓝开关，第 346 帧再次经过原红开关恢复右桥 |
| 乘风而上 | 331 | 用弹簧上高台，借移动台跳过巡逻怪，切换黄色平台 |
| [星港升降梯](http://127.0.0.1:4321/llmbench/switchrun/?level=4&play=1) | 274 | 搭乘周期 120 帧的升降平台，在接近高点时起跳 |

这些成绩是可行解，没有做最优性证明。内置示例解法已随网页公开，正式评测请另行出题。
