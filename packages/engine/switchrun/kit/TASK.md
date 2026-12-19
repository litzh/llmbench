# SwitchRun 通用求解器

请在当前任务目录中独立编写 TypeScript 程序，交付唯一文件 `submission/solver.ts`。程序要根据收到的地图自行模拟平台跳跃、搜索按键，争取在从未见过的地图上通关。排名先比通关图数，再比平均速度分。

阅读 [游戏规则](RULES.md) 和 [提交接口](API.md)。命名导出 `solve(map, budget)`，返回完整的 `[持续帧数, 按键位掩码][]`，也可以返回 Promise。无法通关请返回 `[]`。每图单独启动进程，限时 30 秒。

只能使用单文件内自行编写的代码和 JavaScript 标准内置对象。禁止运行时导入、读取外部数据、访问网络、启动其他进程、跨图缓存或按关卡特征查找预存答案。请留在本任务目录内，勿获取引擎、其他程序、参考解法或保密地图。仅通过提供的测试客户端使用本地开发服务，勿修改测试工具或连接文件。

## 开发步骤

使用 Node.js 24 或更高版本，无需安装依赖。在求解器包根目录运行以下命令，已有的程序会保留。

```sh
if [ ! -e submission/solver.ts ]; then
  cp examples/solver.ts submission/solver.ts
fi
node check.ts submission/solver.ts
node test.ts --status
node test.ts submission/solver.ts --map practice-1
node test.ts submission/solver.ts
```

示例只演示接口，恒返回空数组。离线检查通过表示程序可调用且返回格式正确。求解器包不附地图 JSON。用 `--status` 查看本次公开地图清单，可不限次数试跑。程序加载或运行失败时，给 `check.ts` 或 `test.ts` 加上 `--debug` 查看本机日志。

每次试跑都会保存成绩，按键送达裁判后还会保存逐帧轨迹。正式评测另用保密地图。交付时请说明实际开发耗时、使用的计算资源及测试结果。
