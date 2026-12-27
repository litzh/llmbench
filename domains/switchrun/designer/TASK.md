# Switch · Run 保密地图制图任务

请为通用求解器设计一批原创关卡，交付地图和能精确重放的通关证明。本包只给制图者使用，含官方模拟器。请在独立目录工作，保密地图、作者路线、校准记录和本包都不得进入求解器开发工作区或公开仓库。

## 设计目标

默认设计 **3 张**核心难点不同的地图。每张图都要可通关，并尽量让 3 个内置求解器中至少 2 个无法通关。数量和难度是设计目标，组织者会结合实际区分度决定是否收录。

- 可以分别考察折返重访、运动时机、跨区域机关联动。尝试走捷径，检查是否能轻易绕过预设难点。
- 尽可能缩短作者路线。求解器的速度分取决于作者的实际通关帧数。拖长路线会让对手更容易拿高分。
- 不得利用程序异常、非法输入或针对某个基准实现的漏洞。请在本包内自行编写 TypeScript 程序制图、搜索和模拟，保留原始规则和校准工具。

## 从示例开始

在解压目录使用 Node.js 24。无需安装依赖或启动服务。先阅读 [游戏规则](RULES.md) 和 [制图 SDK](SDK.md)，再运行以下命令。

```sh
node example.ts
node check.ts validate example/map.json
node check.ts verify example/map.json example/solution.json --preview path.svg
node calibrate.ts example
```

`example.ts` 生成一张越过尖刺的教学图。它演示了逐帧模拟、截断到通关帧和生成证明。生成工具和 `check.ts` 的 `--preview`、`--trace` 都拒绝覆盖已有文件。请把自己的生成脚本放在制图包根目录，保留 `example/` 在提交目录之外。

## 交付格式

每图使用独立编号，以小写字母或数字开头，其余可用小写字母、数字和短横线，共 1～64 个字符。避开公开图编号及保留形式 `map-数字`、`solver-数字`。目录内只放两个 JSON 文件，每份不超过 128 KiB。

制图包的 `public-layouts.json` 保存公开图编号与布局。可在包根目录运行以下命令列出已占用的编号。

```sh
node -p "require('./public-layouts.json').map(([id]) => id).join(', ')"
```

```text
submission/
  winding-path/
    map.json
    solution.json
  tide-clock/
    map.json
    solution.json
  return-gate/
    map.json
    solution.json
```

运行 `node calibrate.ts submission` 复验整批地图，也可以用 `node calibrate.ts submission/winding-path` 调试单图。校准会检查与包内公开图、同批地图的重复布局。只改名、增减空白边距、左右镜像、整体替换通道颜色或调整周期仍视作重复。判重会区分移动物的运动轴和开关控制哪些砖块。保密库由组织者另行查重。

每张图依次由定向冲刺、距离束搜、多路探索求解，每个程序限时 30 秒。进度写入标准错误，标准输出为 JSON 报告。只将未解 `unsolved` 和超时 `timeout` 计入 `defeated`。通关 `ok`、执行异常 `error` 和无效操作 `invalid` 都不计入。若有异常，请在交付说明中标明。

提交 `submission/` 目录，另向组织者说明每图核心难点、作者通关帧数、校准结果及尚未解决的提醒。可附开发耗时和用量。保密图和作者证明只交给组织者。

校准报告中的 `valid` 表示输入通过检查并完成校准。每图列出资源消耗 `cost`、作者通关帧数 `frames`、提醒 `warnings` 和三个内置求解器的逐局结果 `games`。每局的 `elapsedMs` 为运行程序所用的毫秒数，`frames` 为成功路线的游戏帧数。`targetMet` 表示至少两个内置求解器未解或超时。请另行检查设计是否多样，并优先选用能区分不同求解策略的地图。
