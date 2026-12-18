# 消耗牌与奖励

[手册首页](../RULES.md) · [商店与卡包](shop.md) · [效果牌](jokers.md) · [资金与结算](economy.md)

| 物品 | 从观察中取 ID | 图鉴字段 |
| --- | --- | --- |
| [消耗牌](../catalog/consumables.json) | 库存用 `consumables[].id`，商品和包内选项用 `itemId` | `type` 区分 22 张塔罗牌（`Tarot`）、12 张星球牌（`Planet`）和 18 张幻灵牌（`Spectral`） |
| [优惠券](../catalog/vouchers.json) | 在售用 `shop.vouchers[].id`，已兑换的 ID 在 `vouchers` 中 | `tier` 区分基础券与升级券，`prerequisite` 给出前置券 ID |
| [标签](../catalog/tags.json) | 预告用 `blinds[].skipTagId`，待触发的 ID 在 `pendingTags` 中 | `minAnte` 是生成该标签所需的最低底注 |

## 何时可以使用消耗牌

选关、对战、结算、商店和开包时均可操作库存。`USE_CONSUMABLE` 用 `index` 指向当前消耗牌栏。成功使用会移除该牌，不扣出牌或弃牌次数。`SELL_CONSUMABLE` 只出售，既不应用牌面效果，也不计入使用记录。结算阶段的奖励已经算好，此时改变余额不会重算本轮利息。

用 `BUY_SHOP_CARD` 购买的消耗牌进入库存，需要空位。包内消耗牌用 `PICK_PACK_CHOICE` 直接使用，`index` 指向 `boosterPack.choices`。每选一次扣减一次 `chooseLeft`，无需先占用消耗牌槽。使用自有消耗牌不扣包内选择次数。`SKIP_PACK` 可以放弃剩余选择，已选效果保留。

### 手牌和目标

`needsHand` 表示至少要有一张可操作的手牌。对战时使用当前手牌，`Arcana` 和 `Spectral` 包内使用临时手牌，二者都可从 `hand` 读取。临时手牌从本局牌组中抽取，张数受基础手牌上限和牌组张数限制，不计临时加成与效果牌加减。其他包没有临时手牌。

| `minTargets` 至 `maxTargets` | 使用规则 |
| --- | --- |
| 0 至 0 | 省略 `targets`，也不能传空数组。即使无需指定目标，部分幻灵牌仍要求非空手牌 |
| 1 至 1 | 指定一张手牌，包括单张增强、印章、`c_aura` 和 `c_cryptid` |
| 1 至 2 | `c_magician`、`c_empress`、`c_heirophant`、`c_strength`、`c_hanged_man` 可选一张或两张 |
| 1 至 3 | `c_star`、`c_moon`、`c_sun`、`c_world` 可选一至三张 |
| 2 至 2 | `c_death` 必须选两张，将右边那张的牌面属性复制给左边那张。方向由当前手牌位置决定 |

目标使用当前手牌中互不相同的零基下标。比如 `{"type":"USE_CONSUMABLE","index":0,"targets":[1,4]}` 中的 `0` 指消耗牌栏第一个位置，`1` 和 `4` 指第二张和第五张手牌。若使用的是 `c_death`，第二张变成第五张的副本。出牌与弃牌的强制选牌要求不限制消耗牌目标。除 `c_aura` 外，背面手牌也可作为目标。可执行组合已在本步 `actions` 中列出。

### 容量和其他使用条件

`consumableSlots`、`jokerSlots` 已包含持有的 `Negative` 版本提供的同类槽位。使用库存中的消耗牌时先移除该牌，再判断生成物能否放入。普通版本可腾出一个位置，移除 `Negative` 时对应额外槽位也会消失。直接选择包内消耗牌不会腾出库存位置。

| 物品 | 使用条件和结果 |
| --- | --- |
| `c_fool` | `lastTarotOrPlanetId` 须已有记录，且使用后有消耗牌空位。复制品为 `Base`，不复制旧版本和附加卖价。连续使用时原记录仍有效 |
| `c_high_priestess`、`c_emperor` | 按当前空位生成零至两张。即使没有空位也能使用 |
| `c_judgement`、`c_wraith`、`c_soul` | 必须有一个效果牌空位。生成一张 `Base` 效果牌。`c_wraith` 还会将资金归零 |
| `c_wheel_of_fortune`、`c_ectoplasm`、`c_hex` | 至少持有一张正面朝上的 `Base` 效果牌才可使用。具体目标从全部 `Base` 效果牌中随机选取，无需指定下标 |
| `c_ankh` | 持有至少一张效果牌即可。原牌和复制品都保留，其他带 `Eternal` 的牌也保留。原牌为 `Negative` 时，复制品不增加槽位 |
| `c_aura` | 所选手牌必须正面朝上，且版本为 `Base` |
| `c_familiar`、`c_grim`、`c_incantation`、`c_sigil`、`c_ouija`、`c_immolate` | 需要非空手牌，无需指定目标。`c_immolate` 在不足五张时也可使用 |

### 牌组和使用记录

对战和开包时，改点数、换花色、赋予增强或印章、改变版本、增牌及销毁都会影响本局后续牌组。每张扑克牌只保留一种增强、一种印章和一个版本，三者可以共存。更换增强会清除永久失效标记，当前首领仍可使它失效。各字段的计分规则见[修饰图鉴](../catalog/modifiers.json)。

- `c_death` 覆盖一张已有牌的点数、花色、增强、版本、印章和永久筹码，不增加总张数。`c_cryptid` 额外加入两张牌。`c_familiar`、`c_grim`、`c_incantation` 生成的牌为 `Base`，无印章，增强从 `Stone` 以外的七种中选取。
- 每新增一张扑克牌，生效的 `j_hologram` 的乘数增加 0.25。销毁人头牌使生效的 `j_caino` 的乘数增加 1。`c_hanged_man` 销毁玻璃牌可使 `j_glass` 的乘数增加 0.75，幻灵牌销毁玻璃牌不触发此增长。
- 对战中使用消耗牌后，手牌非空就保留当前张数，即使已超过或低于上限。手牌清空时按弃牌后的补牌规则抽牌，仍为空则进行轮末判定。开包的临时手牌清空后不补牌。
- 所有已使用的塔罗牌都计入 `j_fortune_teller` 的累计次数。除 `c_fool` 外，塔罗牌和星球牌会更新 `lastTarotOrPlanetId`。幻灵牌不更新该字段。购买、生成和持有都不算使用。
- 星球牌让 `handName` 对应牌型升一级，基础筹码与基础倍率分别增加 `levelChips` 和 `levelMult`。`requiresPlayed` 为真表示该牌型须先在本局成功计入出牌统计，其星球牌才进入常规候选。被首领拦截的出牌和预览均不解锁牌型。
- 每用一张星球牌，生效的 `j_constellation` 的乘数增加 0.1。`j_satellite` 结算时统计本局用过的不同星球牌种数。`c_black_hole` 和 `tag_orbital` 只调整等级，不算使用星球牌，也不解锁牌型。

## 消耗牌从哪里来

商店单卡在本评测中可出现塔罗牌和星球牌。幻灵牌可由卡包或特定效果产生。`packOnly` 为真时，该牌只在包中出现，`cost` 为 0 表示选中时不另收费。卡包本身仍按标价购买。下面的卡包概率以该牌未被去重规则排除为前提。

| 来源 | 生成规则 |
| --- | --- |
| `Arcana` 包 | 每个位置有 0.3% 的机会出现 `c_soul`。未出现时，持有 `v_omen_globe` 有 20% 的机会出现普通幻灵牌，其余为塔罗牌 |
| `Celestial` 包 | `v_telescope` 可固定首个位置。其他未固定的位置有 0.3% 的机会出现 `c_black_hole`，其余为已解锁牌型的星球牌 |
| `Spectral` 包 | 每个位置先有 0.3% 的机会出现 `c_soul`，未出现时另有 0.3% 的机会出现 `c_black_hole`，其余为普通幻灵牌 |
| 蓝色印章 | 过关时留在手中的有效牌每次触发，生成最后一手牌型对应的星球牌，允许重复。`j_mime` 可增加触发次数 |
| 紫色印章 | 有效牌被主动弃掉时生成随机塔罗牌。被 `bl_hook` 弃掉也会触发，此时可以生成已持有的同款 |
| 效果牌 | `j_8_ball`、`j_hallucination`、`j_cartomancer`、`j_superposition`、`j_vagabond` 可生成塔罗牌。`j_sixth_sense`、`j_seance` 可生成普通幻灵牌。`j_perkeo` 离店时可将已持有的消耗牌复制为 `Negative` |

印章和效果牌向库存生成普通消耗牌时也需要空位。随机生成通常会排除已持有的同款，同一效果连续生成时逐张检查。商店和卡包还排除未售商品及同批已展示的同款。生效的 `j_ring_master` 可解除一般的重复限制。普通幻灵牌范围不含 `c_soul` 和 `c_black_hole`。常规候选耗尽时，塔罗牌、星球牌、普通幻灵牌和效果牌分别使用 `c_strength`、`c_pluto`、`c_incantation` 和 `j_joker`。其他生成条件见[商店与卡包](shop.md)及[效果牌](jokers.md)。

## 优惠券的前置与生效时机

商店中用 `BUY_VOUCHER` 兑换尚未购买的优惠券。基础价为 10 元，付款后余额不能低于 `debtLimit`。效果持续到本局结束。`Base` 券的 `prerequisite` 为 `null`，`Upgraded` 券要求先持有对应基础券。购买前置券后，后续新生成的优惠券才可能出现升级券。商店刷新只更换单卡，不重抽优惠券。同一组盲注沿用券位及兑换状态，击败首领进入下一组时更新。

| 类别 | 交互 |
| --- | --- |
| 商店 | 增加单卡位会当场补货。折扣、出现权重和版本概率影响新生成的商品，已展示的价格不重算。折扣会影响出售时的估价。降低刷新基础费保留本店累计加价 |
| 牌型 | `v_telescope` 只看已解锁牌型的 `playedCount`。全部为零时指定高牌，正数并列时选 `priority` 数字最小者。`v_observatory` 在效果牌结算后，对每张匹配最终牌型的库存星球牌将倍率乘 1.5。仅满足次级牌型条件不触发 |
| 资源 | 基础出牌次数、弃牌次数、手牌上限和商店单卡位的两级增量可以累加。`v_crystal_ball` 增加消耗牌槽，`v_antimatter` 增加效果牌槽。`bl_needle` 仍可把出牌次数限制为一次，`bl_water` 仍可禁止弃牌。利息券调整计息份数上限，见[资金与结算](economy.md) |
| 底注 | `v_hieroglyph` 和 `v_petroglyph` 每张使底注降低 1，按新底注重新计算目标分。已通过或跳过的关卡不会重开，当前首领、跳关标签和付费重掷记录保留 |
| 首领 | `v_directors_cut` 和 `v_retcon` 在选关时开放 `REROLL_BOSS`。每次花费 10 元并重新确定首领和目标。前者每组限一次，后者取消次数限制 |

## 跳关标签与叠加

只有小盲注和大盲注可以用 `SKIP_BLIND` 跳过。先增加跳关次数并推进关卡，再结算该关的标签。跳关不发过关奖励、不记实际挑战轮次，也不直接进入商店。标签在生成时受 `minAnte` 限制。

- 直接发钱、生成效果牌、重掷首领或升级牌型的标签立即结算。`tag_skip` 包括本次跳关，`tag_orbital` 对应牌型在盲注的 `orbitalHandName` 中。`tag_juggle` 的临时手牌上限加成保留至下一次实际挑战。
- 免费开包类标签会进入 `BOOSTER_PACK`，结束后返回选关。标签开包不触发商店购买卡包时的 `j_hallucination`。即使选过部分选项，主动 `SKIP_PACK` 仍能触发 `j_red_card`。
- `tag_double` 会留在 `pendingTags`。下一次通过跳关获得其他标签时，一次性消耗所有 `tag_double`。有 n 枚就依次结算 n + 1 份。若奖励为卡包，最终只有最后生成的一包可供选择。
- 商店生成单卡时，依取得顺序使用稀有度标签。新生成的效果牌若为 `Base`，还可消耗一枚版本标签。两种标签可以作用于同一张牌。未找到适用商品的版本标签会保留，包内效果牌不消耗这些标签。
- 每次进入商店至多各使用一枚 `tag_coupon` 和 `tag_d_six`。前者不免除优惠券与刷新商品的费用。后者将当店基础刷新费改为零，`j_chaos` 提供的免费次数先消耗且不加价，随后刷新费从零逐次加一。所有 `tag_voucher` 同时兑现，每枚额外增加一个付费券位。
- 每枚 `tag_investment` 在下次击败首领时增加 25 元结算奖励，计入 `cashOut.jokerReward`。这笔钱不参与当轮利息计算。
