# Poker Rogue 自动玩家开发指南

你要交付的是一个常驻的命令行程序。每局由评测端启动一次程序，反复发来当前局面和合法动作。程序在每一步选出一个动作，挑战第 8 底注的首领关。评测端负责运行游戏、控制时间和记录成绩。用任何能逐行读写 JSON 的语言都可以完成任务。

## 查阅规则和图鉴

从 [规则索引](RULES.md) 开始。第 2 版提供八份可直接解析的 JSON，共 335 条。以下命令在任务包根目录运行，不需要开发服务或第三方依赖，不计入额度。

```sh
node catalog.mjs
node catalog.mjs c_sun j_joker bl_window "Full House" Buffoon:Normal
node catalog.mjs --copy ./submission
```

按 ID 查询得到 JSON 数组。最后一条可选命令只复制八份公开图鉴到 `submission/catalog/`，不会改写已有的不同内容。提交时请保留用到的数据。正式评测只提供你的提交目录，不能依赖上级目录的任务包。可以用任意语言在启动时将图鉴一次读入。例如在 Node.js 中按商店物品 ID 查询消耗牌。

```js
import { readFileSync } from 'node:fs'
const entries = JSON.parse(readFileSync('catalog/consumables.json', 'utf8'))
const byId = new Map(entries.map(item => [item.id, item]))
const rulesForOffer = offer => byId.get(offer.itemId)
```

开发时可用公开数据自己计算分数、概率和资源变化。图鉴记录静态规则，`price`、`debuffed`、`state`、`handLevels` 和合法动作随对局改变。查询工具只用于离线开发，不要在策略进程中调用。

## 先跑通协议

在任务包根目录使用 Node.js 24 或更高版本。自测工具没有第三方依赖，可以在离线环境使用。

```sh
node check.mjs ./examples
node check.mjs ./submission
```

第一条运行附带的最小示例。它演示跨消息保留候选、批量预览和处理背面牌，不优化得分。第二条在准备好自己的 `submission/` 目录后运行。自测会执行目录里声明的本机命令，仅对可信代码运行。

每个提交目录根部提供 `agent.json`，只包含以下两个字段。

```json
{
  "name": "demo",
  "command": ["node", "main.mjs"]
}
```

- `name` 长 1–60 个字符，首字符为字母或数字，之后还可以用空格、点、下划线和连字符。可使用中文。
- `command` 是 1–32 个非空字符串。第一个是可执行程序，其余是分开的参数。工作目录是提交目录。不解析 shell 管道、引号或变量。将运行所需的源代码和资源放在提交目录内，使用相对路径。
- Python 标准库程序可写成 `["uv","run","--no-project","--offline","python","-u","main.py"]`。确保在评测机上离线可运行，提前说明所需语言版本和依赖。
- 运行时不能联网、调用模型、读取其他程序或存档、模拟或回滚对局。每局独立决策，不能依赖运行顺序、固定答案或种子。

## 用开发服务试跑真实对局

评测方提供本机开发服务时，可以用 `test.mjs` 检查自己的程序在真实对局中的表现。策略始终在本机以独立进程运行。测试工具负责连接本机回环地址、转发观察和动作、记录诊断。服务端控制游戏进程、种子、计时和额度。开发对局与正式测试分开。

先运行 `node test.mjs --status`。该命令不启动策略，也不消耗局数。返回的 `quota.limit`、`quota.used`、`quota.remaining` 分别表示总额度、已用局数和剩余局数。每个模型累计最多 1,000 局。

通过离线检查后按需运行下列命令。每一条都会启动一个独立批次。

```sh
node test.mjs ./submission
node test.mjs ./submission --games 100 --out ./dev-runs/v1
```

第一条默认试跑 3 局，适合检查程序能否持续做出合法决策。第二条请求 100 局，将报告写入指定的新目录。每批可请求 1–1,000 局。超过剩余额度时整批拒绝，**获准开始后立即扣除整批额度**，正常失败、程序错误、超时或断线都不返还。服务中断时先查余额，再决定是否继续。每次试跑会获得新的对局，不提供指定种子或重赛功能。

若提示开发服务未配置、未启动或认证失败，请联系评测方。工具默认从自身所在目录的 `.poker-dev.json` 获取连接信息，也支持由评测方设置环境变量 `POKER_DEV_CONFIG` 指向配置文件。请勿展示、复制、提交连接凭据或把它传给策略。策略只能按下文的标准输入输出协议与工具通信，不能主动访问服务、报告或其他对局。

### 如何阅读试跑报告

没有指定 `--out` 时，工具在当前工作目录下的 `dev-runs/` 内创建新目录，名称包含时间戳和随机后缀。标准输出是 JSON 摘要，`out` 指向本批目录。标准错误显示进度或故障信息。正常胜负均计入完成局，退出码为 0。若有异常局或配置、连接错误，退出码为 1，优先检查已有报告。

| 文件 | 用途 |
| --- | --- |
| `report.json` | 完整批次的汇总、异常分布、失败首领统计及逐局结果。按 `games[].trace` 查看对应轨迹。 |
| `games.jsonl` | 每结束一局写一行。批次提前中断时仍可分析已完成的局。 |
| `traces/<attempt>.jsonl` | 每步一行，记录决策前的局面、选定动作和可确认的得分变化。最后一行记录本局结果。`attempt` 表示额度内的局次编号。 |

`summary.winRate` 是通关局数除以本批全部局数。`summary.meanAnte` 表示正常完成对局的平均最高底注，最高按 8 计。`summary.reachRates` 依次列出底注 1 至 8 的到达率，比率均在 0 至 1 之间。`summary.reached` 依次列出到达这 8 个底注的局数，第 9 项为通关局数。`distribution` 按终止状态计数，先定位非法动作、超时或协议错误，再看 `bossLosses` 中最常失败的首领。

逐局记录中，`bestHandScore` 是全局最高单手，`finalScore` 和 `targetScore` 是最后一轮的累计分与目标。轨迹中的 `hand` 使用 `AC`、`10H` 等简写，背面为 `?`。将 `action.indices` 还原到当时手牌，结合 `handsLeft`、`discardsLeft`、`roundScore` 和可用的 `handScore` 分析失分。再往前检查 `bossId`、`jokers`、`shop` 与 `money`，判断是否应更早调整购买或留牌。异常局可能含策略标准错误的尾部，请勿把敏感信息写入日志。

这些文件仅用于本地开发，请勿将它们导入网站。批次之间的对局不同，小样本的胜率差异可能来自局面难度。最终以评测方独立运行的结果为准。

## 每一步如何通信

双向使用 UTF-8 JSON Lines，一行一个完整 JSON 对象。标准输入来自评测端，标准输出只能写协议 JSON。每写完一行立即刷新，诊断信息写标准错误。收到输入结束信号 EOF 时退出，退出码为 0。不要等待额外的结束消息。

1. 收到 `{"type":"decide","id":1,"observation":{…},"actions":[…]}`（省略局面和动作内容）。`id` 是每局从 1 开始递增的整数，`observation` 描述当前玩家视角，`actions` 已合并所有候选页。首次观察和候选见 `fixtures/scenes.json` 中的 `regular[0]`。
2. 直接回复 `{"id":1,"action":{"type":"SELECT_BLIND"}}`。动作生效后，若游戏未结束，会收到新局面和下一个编号。
3. 在 `PLAYING_BLIND` 阶段也可以先发一批待预览的手牌。评测端用**同一编号**返回预览。此时可以再次预览或提交唯一的动作。每次收到评测端消息只回复一行。

程序不能主动开局或向服务请求历史、事件、牌库顺序和图鉴。可读取随提交附带的静态图鉴。首个决策限 **5 秒**，包括进程启动和加载数据的时间。后续每个决策限 **1 秒**，同一步内的所有预览和通信共享该时限。每局最多 **60 秒、10,000 个动作**。每步最多预览 **4 批**，每批 **1–1,000 手**。每行回复连换行不超过 **256 KiB**。预览可选，不消耗出牌次数。

### 一次完整的预览交互

在普通样例的第 2 步，手牌按原始下标排列如下。

| 下标 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 牌面 | A♦ | Q♦ | 10♥ | 8♦ | 7♣ | 7♦ | 6♦ | 4♠ |

第一次收到 `id=2` 的决策请求后，策略可以同时查询同花和一对。

```json
{"id":2,"preview":[[0,1,3,5,6],[4,5]]}
```

评测端按请求顺序返回结果。

```json
{"type":"preview","id":2,"previews":[{"hidden":false,"handName":"Flush","displayName":"Flush","baseChips":35,"baseMult":4,"level":1,"scoringIndices":[0,1,3,5,6],"contains":["High Card","Flush"]},{"hidden":false,"handName":"Pair","displayName":"Pair","baseChips":10,"baseMult":2,"level":1,"scoringIndices":[4,5],"contains":["High Card","Pair"]}]}
```

策略选定动作后，仍然使用 `id=2`。

```json
{"id":2,"action":{"type":"PLAY_HAND","indices":[0,1,3,5,6]}}
```

- `handName` 是牌型，`displayName` 是展示名，`level` 是当前等级。`contains` 列举同时满足的牌型条件。`scoringIndices` 是参与计分的牌在原始手牌中的下标，按出牌顺序排列。
- 背面牌参与预览时，结果只有 `{"hidden":true}`。先判断 `hidden` 再读其他字段。某一手隐藏不影响同一批的其他结果。
- 预览只给牌型的基础筹码 `baseChips` 和倍率 `baseMult`。普通计分牌中 A 加 11 筹码，J、Q、K 加 10，数字牌按点数增加。样例同花额外获得 42 筹码，所以本手得分为 `(35 + 42) × 4 = 308`，超过本轮目标 300。实际对局还会受到增强、效果牌、持牌、触发顺序和首领限制的影响。

## 怎么判断局势

每局使用红色牌组、白色难度、全部解锁，从底注 1 开始。每个底注依次有小盲注、大盲注、首领关。前两关有时允许跳过，首领关必须挑战。攻克首领后进入下一底注，攻克第 8 底注首领即通关。

每轮出牌累计得分达到目标即可过关。每次出牌或弃牌会消耗相应次数并改变手牌，轮内分数不会带入下一轮。目标未达成而出牌机会耗尽通常导致本局失败。过关结算会带来资金，可能包括未用出牌次数奖励和利息。商店可获取长期生效的效果牌、消耗品、优惠券或卡包。收益、费用和容量可能随对局变化，以最新观察和候选动作为准。

| 观察字段 | 读法 |
| --- | --- |
| `phase`、`steps`、`ante`、`round` | 当前阶段、已执行动作数、底注和轮次。初始轮次为 0，跳关不会消耗一次实际挑战。 |
| `blinds`、`activeBlind` | 在 `blinds` 找 `status="Current"` 的选项，`slot` 依次为 0、1、2。挑战中看 `activeBlind.targetScore` 和 `disabled`。其他阶段 `activeBlind` 可能为空。 |
| `roundScore`、`handsLeft`、`discardsLeft` | 本轮累计分、可出牌次数、可弃牌次数。目标分减累计分得出缺口。 |
| `playedHands`、`handLevels` | 本轮已打出的牌型，以及按牌型名索引的等级、使用次数和解锁状态。有些首领会限制重复牌型或出牌张数。 |
| `hand`、`handSize`、`drawCount`、`discardCount` | 本步可操作手牌、手牌容量、抽牌堆和弃牌堆张数。按实际数组长度处理，开包时可能是临时手牌。 |
| `remainingDeck` | 按牌面汇总剩余张数，例如 `AS` 是黑桃 A。可能包含尚未揭开的手牌和弃牌，因此合计可能超过 `drawCount`。 |
| `jokers`、`jokerSlots`、`consumables`、`consumableSlots` | 效果牌与消耗牌各有库存和槽位上限。效果牌有版本、动态状态和触发顺序。背面效果牌可能仅有 `faceDown`。 |
| `money`、`debtLimit`、`cashOut` | 资金、允许的最低余额、结算明细。领取前查看 `cashOut.total`。 |
| `shop`、`boosterPack` | 只在对应阶段读取。价格取 `price`，卡包看 `choices`、`chooseLeft` 和 `returnPhase`。 |
| `vouchers`、`pendingTags` | 已兑换的持续效果，以及等待触发的标签。 |

明牌使用字符串 `rank`（`"2"` 到 `"10"`、`"J"`、`"Q"`、`"K"`、`"A"`）和 `suit`（`Spades`、`Hearts`、`Clubs`、`Diamonds`）。还可能有 `enhancement`、`edition`、`seal`、`permaChips`、`debuffed` 等修饰。`faceDown:true` 的牌可能没有点数或花色，`forceSelected:true` 的牌需要按约束选入。

### 从小盲注开始规划首领关

在小盲注选关时，**已经能看到本底注的首领**。例如普通样例的第一次决策中，小盲注的目标是 300，首领目标是 600，此时 `activeBlind` 仍为空。以下代码分别读取将要面对的首领和正在挑战的关卡。

```js
const boss = observation.blinds.find(b => b.slot === 2)
const current = observation.activeBlind
const canReroll = actions.some(a => a.type === 'REROLL_BOSS')
```

用 `boss.id` 和 `boss.targetScore` 规划接下来的购买、留牌与跳关。`boss.disabled` 为真时，首领的特殊限制已失效。能否花钱重选首领以 `canReroll` 为准。重选后和进入新底注时都要重新读取 `blinds`。挑战中用 `current.targetScore` 计算当前分差，只有 `current?.slot === 2` 时才正在打首领。后续底注的首领尚不可见。具体限制和常用效果字段见 [规则参考](RULES.md)。

## 阶段与动作

所有动作必须有 `type` 字段。除下表所列字段外，不附加理由、评分或客户端状态。数组从 0 开始计数，使用原数组下标。动作执行后旧候选和下标可能全部变化。

| 阶段 | 可选动作与字段 |
| --- | --- |
| `BLIND_SELECT` 选关 | `SELECT_BLIND` 挑战、`SKIP_BLIND` 跳过并领取标签、`REROLL_BOSS` 重选首领。均无其他字段。跳过后也可能进入卡包。 |
| `PLAYING_BLIND` 对局 | `PLAY_HAND` 和 `DISCARD` 带 `indices` 数组。`SORT_HAND` 带 `mode`，取 `rank` 或 `suit`。`MOVE_HAND` 带 `from`、`to`。 |
| `CASH_OUT` 结算 | `CASH_OUT` 无其他字段，领取收益后进入商店。 |
| `SHOP` 商店 | `BUY_SHOP_CARD`、`BUY_SHOP_PACK`、`BUY_VOUCHER` 各带 `index`，分别指向 `shop.cards`、`shop.packs`、`shop.vouchers`。`REROLL_SHOP` 刷新商品，`NEXT_ROUND` 离开商店，两者无其他字段。购买卡包立即进入开包阶段。 |
| `BOOSTER_PACK` 开包 | `PICK_PACK_CHOICE` 带 `index` 指向 `boosterPack.choices`，需要时另带 `targets`。也可用 `MOVE_HAND` 移动临时手牌，或用 `SKIP_PACK` 放弃余下选择。卡包可能允许多次选择。 |
| 多个阶段的库存操作 | `MOVE_JOKER` 带 `from` 和 `to`。`SELL_JOKER`、`SELL_CONSUMABLE` 带 `index`，分别指向 `jokers` 和 `consumables`。`USE_CONSUMABLE` 带 `index` 和候选要求的 `targets`。 |
| `WIN_PROMPT`、`GAME_OVER` 终局 | 评测固定通关即停，正常终局或达到步数上限后不会再发决策。无需输出结束动作。其他规则中若 `WIN_PROMPT` 仍可操作，候选可能包括 `END_RUN`、`CONTINUE_ENDLESS`。 |

`actions` 中只有 `PLAY_HAND` 和 `DISCARD` 是约束。示例中的首手出牌约束如下。

```json
{"type":"PLAY_HAND","minCards":1,"maxCards":5,"availableIndices":[0,1,2,3,4,5,6,7],"requiredIndices":[],"orderMatters":true}
```

从 `availableIndices` 选择 `minCards` 到 `maxCards` 个互不重复的下标，包含全部 `requiredIndices`。提交 `{"type":"DISCARD","indices":[2,7]}` 这样的动作即可，不要把约束字段原样发回。预览也必须遵守选牌约束。八张牌中任取 1 至 5 张，不计顺序有 218 种组合。先处理强制牌，再考虑剩余位置。动作合法仍可能因首领限制得到零分。

其他候选已经是具体动作，直接取原对象即可。`targets` 表示目标手牌或临时手牌下标，无目标时省略。例如 `{"type":"USE_CONSUMABLE","index":0,"targets":[0,1,2]}`。出售或购买前检查候选中是否存在对应动作。不要反复排序、移动或用尽预算后继续等待消息。

## 离线检查覆盖范围

`fixtures/scenes.json` 保存两组从玩家视角采集的固定局面。`regular` 的 9 步经过选关、出牌、结算、商店、开包和带消耗牌的下一轮。`hidden` 的 2 步另用暗牌挑战构造边界情况，常规评测不开启此挑战。每组启动独立进程，编号重新从 1 开始。

`check.mjs` 逐步检查回复格式、编号、时限、选牌约束和预览批次。它按当前样例返回真实牌型预览，并保持传入的计分顺序。非选牌动作与候选逐项比较，建议保留原字段和 `targets` 顺序。正式评测由引擎判定合法性。

每次自测的下一帧取自预先录制的轨迹，与你选择的动作无关。自测通过表明程序能处理这些消息，不能推算胜率。建议另测无弃牌机会、必须选入指定牌、买不起商品、背面牌和拒绝重复下标等边界。
