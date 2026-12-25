# poker-rogue-engine

Node.js 24+ 的本地游戏引擎。包版本为 `0.1.0`，JSON Lines 协议版本为 `1.0`。这是私有包，运行时只需要 Node.js。

## 构建与本地安装

在独立源码目录运行以下命令。测试和打包都会先编译源码。

```sh
npm install
npm run build
npm test
npm pack
```

将 `poker-rogue-engine-0.1.0.tgz` 复制到使用方项目中，再执行 `npm install ./poker-rogue-engine-0.1.0.tgz`。包内包含 ESM 模块、类型声明、JSON Lines 服务、规则数据与 Python 客户端。牌库与规则数据按包所在位置读取。

## 进程内使用

每个 `GameEnvironment` 实例持有一局当前游戏。可以在安装后的项目中将以下代码保存为 `play.mjs`，然后运行 `node play.mjs`。

```js
import { GameEnvironment, getGameData } from 'poker-rogue-engine'

const game = new GameEnvironment()
console.log(getGameData().decks.map((deck) => deck.id))
game.request('reset', { seed: 'TEST1234' })
console.log(game.request('legal_actions'))
const { observation } = game.request('step', { action: { type: 'SELECT_BLIND' } })
console.log(observation.phase, observation.hand)
game.request('close')
```

`request(method, params)` 同步返回结果，拒绝请求时抛出 `GameError`。TypeScript 可从包根导入 `Config`、`Action`、`RunState` 和 `GameData` 等类型。`getGameData()` 返回进程内共享的数据，请勿修改。如果需要可修改的条目，可通过 `catalog({ category: 'decks' })` 读取副本。

## JSON Lines 服务

在安装后的项目中执行 `npx --no-install poker-rogue-engine`。在源码目录可运行 `node src/server/index.ts`，构建后可运行 `node dist/server/index.js`。向标准输入逐行写入请求，标准输出逐行返回同一 `id` 的响应。诊断信息写入标准错误。

```jsonl
{"id":1,"method":"hello"}
{"id":2,"method":"reset","params":{"seed":"TEST1234"}}
{"id":3,"method":"legal_actions"}
{"id":4,"method":"step","params":{"action":{"type":"SELECT_BLIND"}}}
{"id":5,"method":"observe"}
{"id":6,"method":"stats"}
{"id":7,"method":"close"}
```

成功响应包含 `ok: true` 和 `result`，失败响应包含 `ok: false` 和 `error`。通过 `hello` 查看全部方法、默认配置和协议版本。下标从 0 开始，种子由 1 至 8 个 ASCII 字母或数字组成。

- 默认使用玩家视角。以 `allowSimulation: true` 开局后可使用 `simulate`、`snapshot` 和 `restore`。玩家视角的模拟会重新采样隐藏信息。新开局会使旧快照失效。
- 默认关闭自动存档。用 `save` 和 `load` 按名称读写存档，或以 `persist: true` 开启自动存档。默认保存到进程工作目录的 `saves/`，可用环境变量 `POKER_ROGUE_SAVE_DIR` 指定独立目录。

## Python 示例

需要 Python 3.10+ 和 Node.js 24+。在包目录运行以下命令，可查看固定种子的决策与统计。客户端优先使用已构建的服务，未构建时使用源码。

```sh
python3 examples/python/play.py --seed TEST1234 --agent greedy --trace
```
