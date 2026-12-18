# Poker Rogue 玩家手册 · 第 2 版

本手册覆盖评测环境 0.1.0 的固定对局。直接查阅公开规则不消耗开发额度。开局、牌库顺序、随机结果和未来商品由评测方保管。编写策略时可用可见信息自行估分，实际得分与可执行动作以当步观察为准。

## 从这里开始

| 要解决的问题 | 查看 |
| --- | --- |
| 程序如何接入，如何预览和试跑 | [开发指南](GUIDE.md) |
| 哪些牌计分，如何升级，倍率和重复触发怎样排序 | [牌型与计分](rules/scoring.md) |
| 选关、发牌、弃牌、首领和禁用的处理时机 | [关卡与交互](rules/interactions.md) |
| 奖励、利息、售价、借款及容量 | [资金与结算](rules/economy.md) |
| 商店权重、版本概率、刷新、开包和去重 | [商店与卡包](rules/shop.md) |
| 效果牌的触发时机、复制、成长和条件 | [效果牌](rules/jokers.md) |
| 消耗牌目标、优惠券和跳关标签 | [消耗牌与奖励](rules/items.md) |

## 一局如何进行

使用红色牌组、白色难度、全部收藏解锁，无挑战、无尽模式或跨局存档。起始 52 张普通扑克牌，四种花色各有 2 至 A 各一张。初始资金 4 元，手牌容量 8，效果牌槽 5，消耗牌槽 2。每轮初始可出牌 4 次、弃牌 4 次。效果牌、优惠券和关卡可以改变这些数值。

1. 从底注 1 开始。每个底注依次为小盲注、大盲注和首领盲注。前两关可跳过以领取一个标签。首领必须挑战。底注 `ante` 与实际挑战轮次 `round` 分别计数。
2. 进入挑战后，从本局当前牌组重新洗牌发牌。一次出牌或弃牌选择 1 至 5 张不同的手牌。出牌累加分数，主动弃牌消耗一次弃牌机会。轮内得分达到 `activeBlind.targetScore` 即过关，不把多余分数带入下轮。
3. 未达标时，出牌次数耗尽或补牌后手牌为空通常会失败。特殊保命效果见 [关卡与交互](rules/interactions.md)。失败结束本局。正常过关先结算再进商店，离店后可以挑战下一关。打败首领会推进底注。
4. 打败第 8 底注的首领即通关，立即结束。比较时优先通关率，通关率相同则比较正常完成局的平均最高底注，最高按 8 计。程序异常和超时计入尝试局数。

### 提前看见首领

从选择小盲注前就能读取当前底注的三个盲注。在 `observation.blinds` 找 `slot === 2`，查看 `id`、`targetScore`、`disabled` 和 `status`。重选首领后重新读取。将来底注的首领尚不可见。只有实际挑战时才使用 `activeBlind` 判断当前限制。

例如 [固定样例](fixtures/scenes.json) 的 `regular[0]` 中，当前是小盲注，目标 300，首领是 `bl_window`，目标 600。当前可以使用方块牌正常计分。到了首领关，若限制仍然有效，方块牌将失效。

## 八份公开图鉴

每份文件是 UTF-8 JSON 数组，条目都有唯一的 `id`、分类 `type` 和中文规则 `effect`。可购买物品的 `cost` 是基础价，实际交易按 `price`。费用为 0 且标有 `packOnly` 的消耗牌仅在包内出现。使用 `node catalog.mjs c_sun` 可查询一条。要在策略中加载图鉴，见 [开发指南](GUIDE.md)。

| 文件 | 条数 | 对应局面与关键字段 |
| --- | ---: | --- |
| [hands.json](catalog/hands.json) | 12 | 以 `handName` 匹配。优先级、基础筹码和倍率、升级增量、关联星球牌 |
| [blinds.json](catalog/blinds.json) | 30 | 以盲注 `id` 匹配。槽位、最低底注、目标乘数、奖励、限制及是否兼容 j_matador |
| [jokers.json](catalog/jokers.json) | 150 | 持有时用 `jokers[].id`，商品用 `itemId`。稀有度、触发、复制和状态 |
| [consumables.json](catalog/consumables.json) | 52 | 库存用 `consumables[].id`，商品用 `itemId`。类别、目标数量、效果与牌型关联 |
| [vouchers.json](catalog/vouchers.json) | 32 | 以 `shop.vouchers[].id` 或已兑换 ID 匹配。级别与前置条件 |
| [tags.json](catalog/tags.json) | 24 | 以 `skipTagId` 或 `pendingTags` 中的 ID 匹配。最低底注与触发条件 |
| [packs.json](catalog/packs.json) | 15 | 以 `category` 和 `size` 用英文冒号连接，例如 `Buffoon:Normal`。查看权重、展示数和可选数 |
| [modifiers.json](catalog/modifiers.json) | 20 | 用 `field` 和 `value` 联合匹配。增强、版本、印章、贴纸分别对应不同字段 |

明牌中的 `enhancement: "Gold"` 与 `seal: "Gold"` 可以同时存在，含义不同。带 `faceDown: true` 的条目可能没有具体 ID 或牌面。普通扑克牌商品的 `itemId` 由点数和花色构成，应读 `playingCard`，无需在消耗牌或效果牌中查找。已获得的牌可能在本局中成长，判断时同时使用当前观察里的动态字段。
