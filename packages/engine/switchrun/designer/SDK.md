# 制图 SDK

在包根目录新建 TypeScript 文件，从 `./sdk.ts` 导入需要的工具，用 Node.js 24 直接运行。完整示例见 [example.ts](example.ts)。

## 从草稿到地图

```ts
import { MapBuilder } from './sdk.ts'

const builder = new MapBuilder(24, 12, '折返练习')
  .fill(0, 10, 24, 2, '#')
  .setSpawn(1, 9)
  .setGoal(21, 9)
  .set(5, 9, '1')
  .set(16, 9, 'R')
  .set(10, 4, '<')
  .setMotion(10, 4, 'y', 120)

const { cost, errors, warnings } = builder.validate()
console.log({ cost, errors, warnings })
const map = builder.export()
```

坐标从左上角 (0, 0) 开始。宽 16～64 格，高 10～32 格，总面积最多 1024 格，预算 100 点。名称 1～24 个可见字符。元素价格和运动范围见 [游戏规则](../kit/RULES.md)。

| 调用 | 用途 |
| --- | --- |
| `set(x, y, tile)`、`fill(x, y, w, h, tile)` | 放置单格或填充矩形，使用 `.` 擦除。改变该格字符时会清除已有的移动配置 |
| `setSpawn(x, y)`、`setGoal(x, y)` | 移动唯一的起点和终点 |
| `setMotion(x, y, axis, period)` | 先放置移动物，再设置 `x` 或 `y` 轴和 60、120、180、240 帧之一 |
| `draft()`、`validate()`、`export()` | 取出草稿、静态检查、导出合法地图。存在错误时导出会抛出异常 |

静态检查会查尺寸、资源、元素、运动轨迹和出生点安全。提醒供人工检查。要证明可解，仍需完整的按键序列。

## 模拟和搜索

- `new Game(map)` 从第 0 帧开始。`step(input)` 推进一帧，返回新状态。`simulate(inputs)` 接受逐帧按键整数，遇到终局立即停止。
- `Action.LEFT`、`RIGHT`、`JUMP`、`RUN` 可按位或组合，例如 `Action.RIGHT | Action.JUMP`。用 `Action.NONE` 松开全部按键。
- `snapshot()` 读取状态副本，`restore(snapshot)` 恢复本图状态，`clone()` 创建独立搜索分支。`stateKey()` 包含帧号、机关状态和按键状态。即使在静态图中，其他字段相同的不同帧也会得到不同的键。
- `getState()` 返回状态副本。位置与速度均以每格 256 单位表示。`isSolid(x, y)` 按当前机关状态判断实体格。左右和上方越界视为实体，底部越界视为空气，薄平台与弹簧另行判定。
- `getEntities(frame)` 返回指定帧的移动物数组。每项包含地块字符 `tile`、格坐标锚点 `x`、`y`、运动轴 `axis`、周期 `period`，以及按模拟单位计的 `left`、`top`、`width`。返回值没有 `height`，巡逻怪高 256 单位，移动平台按顶面判定。
- 在 `isFinished()` 或 `isDead()` 后停止输入。第 3600 帧通关仍有效。用 `game.replay(compress(inputs))` 将逐帧按键压缩成绑定地图和规则版本的证明。

## 复验与排错

`verify(map, solution)` 复验完整解法。检查 `valid`，成功后保存地图和解法。若失败，查看 `failureFrame`、`error` 和 `history`。用 `eventsOf(history)` 定位跳跃 `jump`、着地 `land`、反弹 `bounce`、机关翻转 `switch`、通关 `won` 和失败 `failed` 事件。调整地图后应重新生成并复验证明。

```sh
node check.ts validate example/map.json --preview layout.svg
node check.ts verify example/map.json example/solution.json --trace frames.json
node calibrate.ts submission > calibration.json
```

校准报告中的 `valid` 表示输入通过检查并完成校准。每图列出资源消耗 `cost`、作者通关帧数 `frames`、提醒 `warnings` 和三个内置求解器的逐局结果 `games`。每局的 `elapsedMs` 为运行程序所用的毫秒数，`frames` 为成功路线的游戏帧数。`targetMet` 表示至少两个内置求解器未解或超时。请另行检查设计是否多样，并优先选用能区分不同求解策略的地图。
