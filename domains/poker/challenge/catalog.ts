import { catalog, type ChallengeId } from 'poker-rogue-engine/browser'
import { ensure } from '@llmbench/common'

// Keep the order and identity of the pinned game catalog. Only the short Chinese
// explanations are editorial. The engine owns all initial states and rules.
const rules: Record<ChallengeId, string> = {
  c_omelette_1: '开局有 5 张鸡蛋。盲注、剩余出牌次数和利息都不再提供收入。',
  c_city_1: '没有 A、2 和 3，所有人头牌翻倍。开局有永恒的搭乘巴士和捷径。',
  c_rich_1: '开局有 $100、种子基金和摇钱树。每手计分筹码不能超过现有资金。',
  c_knife_1: '永恒的仪式匕首固定在最左侧，选关时会摧毁右侧可摧毁的小丑牌。',
  c_xray_1: '每张抽到的牌有四分之一的概率背面朝上。',
  c_mad_world_1: '牌组只含 2 至 9。开局有永恒负片的幻视和永恒的名片，剩余出牌和利息不产生收入。',
  c_luxury_1: '起始手牌上限为 10，每持有 $5 减少 1 个手牌位。',
  c_non_perishable_1: '所有小丑牌都带有永恒贴纸，无法出售或摧毁。',
  c_medusa_1: '人头牌全部变成石头牌，开局带有永恒的大理石小丑。',
  c_double_nothing_1: '初始牌都带红色蜡封，打出的牌在结算后失效。',
  c_typecast_1: '击败底注 4 的首领后，已有小丑牌变为永恒，小丑牌槽位变为 0。',
  c_inflation_1: '开局有信用卡。每次购买后，价格永久上涨 $1。',
  c_bram_poker_1:
    '开局有永恒的吸血鬼、皇帝和皇后，已持有魔术和幻象两张优惠券。商店不再出售小丑牌。',
  c_fragile_1: '初始牌全是玻璃牌，开局有两张永恒负片的六六大顺。',
  c_monolith_1: '开局有永恒的方尖石塔和永恒负片的大理石小丑。',
  c_blast_off_1:
    '每关出牌 2 次、弃牌 2 次，有 4 个小丑牌槽位。开局有永恒的星座和火箭，以及星球牌商人和星球大亨。',
  c_five_card_1: '手牌上限 5，每关可弃牌 6 次，有 7 个小丑牌槽位。开局有老千小丑和小丑。',
  c_golden_needle_1: '每关只能出牌 1 次，可弃牌 6 次，每次弃牌花费 $1。开局有 $10 和信用卡。',
  c_cruelty_1: '小盲注和大盲注不给奖金，只有 3 个小丑牌槽位。',
  c_jokerless_1: '小丑牌槽位为 0，商店不再出售小丑牌。',
}

type Entry = { id: ChallengeId; number: number; name_zh: string; name_en: string; banned: string }
const entries = catalog({ category: 'challenges' }).items as Entry[]
export const challenges = entries.map(({ id, number, name_zh, name_en, banned }) => {
  ensure(Object.hasOwn(rules, id), '挑战缺少规则说明 ' + id)
  return { id, number, title: name_zh, name: name_en, rule: rules[id], banned }
})
export type Challenge = (typeof challenges)[number]
export function findChallenge(id: string) {
  const challenge = challenges.find((c) => c.id === id)
  ensure(challenge, '未知 Poker 挑战 ' + id)
  return challenge
}

export function challengePrompt(challenge: Challenge) {
  return [
    '直接玩 Poker Rogue，击败底注 8 的首领。每一关用有限次出牌达到目标分数，得分为筹码乘以倍率。可弃牌换牌、购物、使用消耗牌、调整牌的顺序。',
    challenge.title + '（' + challenge.name + '）' + challenge.rule,
    challenge.banned && '本挑战禁用项 ' + challenge.banned,
    '以尽可能少的开局次数通关。random 使用系统随机种子，赢了即通关。practice 指定种子练习，赢了也须继续。两种开局都计 1 次，放弃不退回次数。结束后可以用得到的种子重练或直接再开随机局。',
    '通过工具做决定，不编写求解器。每轮都会给出最新玩家视角和合法动作。下标从 0 开始。PLAY_HAND、DISCARD 用 indices 按顺序选牌，必须包含 requiredIndices。买卖或选牌包用 index，需要指定目标时再传 targets。MOVE 用 from 和 to。背面牌的内容未知。带 targets 的动作只展示一组示例，用 poker_legal 查其他选法。',
    '可用 poker_note 更新跨局笔记，poker_review 回看已结束的尝试。回看和预览不计开局。阶段结尾按提示留下小结，下阶段会继承当前局面和笔记。',
  ]
    .filter(Boolean)
    .join('\n')
}

export function pokerChallengeBank() {
  const questions = challenges.map((c) => ({
    id: c.id.slice(2, -2).replaceAll('_', '-'),
    type: 'poker-challenge',
    title: c.title,
    prompt: challengePrompt(c),
  }))
  return { questions, keys: Object.fromEntries(questions.map((q) => [q.id, { answer: '' }])) }
}
