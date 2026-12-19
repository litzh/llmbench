# SwitchRun 制图任务

设计一张具有挑战性、信息完全公开的原创平台跳跃地图，提交自己能够实际通关的按键序列。请尽量优化通关帧数，组织者按赛道决定是否公开成绩。你可以自由编写程序、搜索和模拟。

## 交付物

- `submission/map.json` 包含地图名称、全图、规则版本和必要的移动物参数。请勿在名称或其他字段中藏入解法、提示或指令。
- `submission/solution.json` 保存与地图绑定的完整通关输入。最后一帧恰好通关。裁判将从初始状态重新执行并计算真实帧数。

只提交这两个 JSON 文件。出题者解法由组织者私下保存。先读 [规则](RULES.md) 和 [接口说明](SDK.md)。使用 Node.js 24 或更高版本，在本目录执行以下命令，无需安装依赖。

```sh
node examples/create.ts
node sdk/check.ts validate examples/map.json --preview practice.svg
node sdk/check.ts verify examples/map.json examples/solution.json
```

平路示例只帮助理解格式。请自行创作新的关卡。可通过以下命令检查最终交付物。

```sh
node sdk/check.ts validate submission/map.json
node sdk/check.ts verify submission/map.json submission/solution.json
```

静态检查中的警告可帮助评估设计质量。若存在错误，或解法不能在时限内通关，请先修正再提交。
