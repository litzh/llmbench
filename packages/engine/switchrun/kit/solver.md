# SwitchRun 解题任务

请让角色从起点到达终点，尽量减少实际消耗的逻辑帧数。地图见 `map.json`，`referenceFrames` 是出题者的通关帧数。你可以自由编写程序、搜索、模拟和优化，成绩只按最终提交的操作序列计算。

## 交付物

只提交 `submission/solution.json`，保存针对给定地图的完整通关按键序列。推荐用 SDK 生成与地图绑定的解法。最后一帧恰好通关。无需提交求解器、过程记录、截图或自报成绩。

先读 [规则](RULES.md) 与 [接口说明](SDK.md)。使用 Node.js 24 或更高版本，在本目录执行以下命令，无需安装依赖。

```sh
node sdk/check.ts validate map.json --preview map.svg
node sdk/check.ts verify map.json submission/solution.json
```

请勿改动题目地图。正式裁判使用组织者保存的原始地图和引擎，从第 0 帧开始重放。
