# TypeScript SDK

本目录可独立运行。使用 Node.js 24 或更高版本，将脚本写成 `.ts` 文件，通过 `node demo.ts` 执行。只需导入 `./sdk/sdk.ts`，无需编译或安装依赖。

## 模拟与分支

```ts
import { readFileSync } from 'node:fs'
import { Game, Action, type Level } from './sdk/sdk.ts'

const map: Level = JSON.parse(readFileSync('map.json', 'utf8'))
const game = new Game(map)
const start = game.snapshot()
const branch = game.clone()
const run = Action.RIGHT | Action.RUN
game.simulate(Array(12).fill(run))
branch.step(Action.JUMP | run)
console.log(game.getState(), branch.getState(), game.stateKey())
game.restore(start)
console.log(game.getEntities(120))
```

| 接口 | 含义 |
| --- | --- |
| `new Game(level)` | 校验并加载地图，每张地图只需构造一次，可以从已有实例克隆 |
| `reset()`、`step(input)` | 重置或推进一帧，返回当前状态副本 |
| `simulate(inputs)` | 接收逐帧整数序列，原地批量推进至序列结束或游戏结束，返回最后的状态副本 |
| `snapshot()`、`getState()`、`restore(state)` | 前两个返回状态副本，后者恢复同图快照。快照用于搜索，不能作为成绩证明 |
| `clone()`、`stateKey()` | 复制游戏分支，或取得包括地图标识、绝对帧号、速度、输入、机关和弹跳状态的去重键 |
| `getTile(x, y)`、`isSolid(x, y)` | 按格取原始字符，或查询当前状态下该格是否四面阻挡。地图上方和两侧视为边界，单向平台与移动物另算 |
| `getEntities(frame?)` | 返回指定帧的全部移动物，省略时使用当前帧。锚点 x、y 用格，实时 left、top、width 用引擎坐标单位 |
| `isFinished()`、`isDead()` | 分别判断成功与失败，失败包括超时 |
| `replay(moves)` | 根据地图标识和版本包装按键序列。这个操作不负责验证 |

状态含 `x,y,vx,vy,frame,input,mask,grounded,bouncing,status`。位置取碰撞箱左上角，速度单位为坐标单位每帧。`input` 保存刚执行的按键，`mask` 低三位分别代表红、蓝、黄通道。`playing` 可继续推进，`won` 表示成功，其余结束状态表示失败。性能敏感时可直接导入 `./sdk/game.ts`，使用纯函数 `initial(world)`、`step(world, state, input)` 产生新状态。

## 生成解法与验题

```ts
import { writeFileSync } from 'node:fs'
import { compress, preview, verify, Game, type Level } from './sdk/sdk.ts'

function submit(level: Level, inputs: number[]) {
  const solution = new Game(level).replay(compress(inputs))
  const result = verify(level, solution)
  if (!result.valid) throw new Error(result.failureFrame + ' ' + result.error)
  writeFileSync('submission/solution.json', JSON.stringify(solution))
  writeFileSync('trace.json', JSON.stringify(result.history))
  writeFileSync('route.svg', preview(level, result.history))
}
```

- `compress(inputs)` 把每帧一个整数压缩为 `[帧数, 按键]` 对的数组。`Action` 提供 NONE、LEFT、RIGHT、JUMP、RUN。
- `verify(level, solution)` 从起点重新验题。返回 `valid, finished, frames, seconds, jumps, switchActivations, history, warnings` 及可能的 `error, failureFrame`。地图非法会抛出异常，建议先调用 `validate(level)` 查看 `errors, warnings, cost`。
- `eventsOf(history)` 按帧列出起跳、落地、反弹、开关切换、通关或失败事件。开关事件的 `color` 为 0、1、2，分别对应红、蓝、黄。
- `preview(level, history?)` 生成全图 SVG 文本。虚线框表示虚影或移动范围，数字标注移动周期，轨迹参数可选。命令行验题时可以加 `--trace frames.json`、`--preview route.svg`。为避免覆盖本地文件，命令行导出的文件名应未被使用。

## 制图接口

```ts
import { MapBuilder } from './sdk/sdk.ts'

const map = new MapBuilder(24, 12, '试验场')
map.fill(0, 10, 24, 2, '#').setSpawn(1, 9).setGoal(22, 9)
map.set(5, 9, '1').fill(8, 7, 3, 1, 'r')
map.set(14, 4, '<').setMotion(14, 4, 'y', 180)
console.log(map.cost(), map.validate())
const level = map.export()
```

`MapBuilder(width, height, name)` 参数默认值为 34、14 和「自制关卡」。`fill(x, y, width, height, tile)` 从左上角起填充矩形。`setSpawn`、`setGoal` 自动移动唯一标记。`setMotion` 要求锚点已经存在。`draft()` 返回未校验的 JSON 对象，`export()` 执行校验并返回规范化的地图对象。可直接用 `JSON.stringify` 序列化。
