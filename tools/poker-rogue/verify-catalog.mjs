// Operator-side audit only. The kit does not depend on the engine.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { unzipSync } from 'fflate'
import { pokerCatalogCounts, pokerKit } from '../../packages/cli/poker.ts'
import { POKER_TASK_VERSION } from '../../packages/engine/poker.ts'
import { engineRoot } from './session.mjs'

const { values } = parseArgs({ options: { engine: { type: 'string' } } })
const engine = engineRoot(values.engine)
const load = (file) => import(pathToFileURL(resolve(engine, 'src', file + '.ts')))
const { catalog } = await load('environment/catalog')
const { consumableTargets, createJokerInstance, getPlanetIdForHand } = await load('core/consumables')
const { createRun } = await load('core/engine')
const { getBaseAnteChips } = await load('core/pricing')
const state = createRun({ seed: 'DEMO296', deckId: 'b_red', stakeId: 'stake_white' })
const files = unzipSync(pokerKit())
const read = (file) => new TextDecoder().decode(files[file])
const groups = { hands: 'poker_hands', packs: 'booster_packs' }
const source = (group) => catalog({ category: groups[group] ?? group }).items
const vouchers = new Map(source('vouchers').map((v) => [v.name_en, v.id]))
const hands = new Map(source('hands').map((h) => [getPlanetIdForHand(h.id), h]))

function fields(group, entry) {
  const { id, cost, type } = entry
  switch (group) {
    case 'hands':
      return {
        type: 'Hand',
        priority: entry.priority,
        secret: entry.secret,
        baseChips: entry.base_chips,
        baseMult: entry.base_mult,
        levelChips: entry.level_chips,
        levelMult: entry.level_mult,
        planetId: getPlanetIdForHand(id),
      }
    case 'blinds':
      return {
        type,
        slot: id === 'bl_small' ? 0 : id === 'bl_big' ? 1 : 2,
        minAnte: entry.min_ante,
        multiplier: entry.score_multiplier,
        reward: entry.reward,
        matador: entry.matador_compatible,
      }
    case 'jokers': {
      const stickers = ['Eternal', 'Perishable', 'Rental'].filter((s) => entry.compat[s.toLowerCase()])
      // Some zero counters appear only on the first activation.
      const initialState = createJokerInstance(state, id).state
      if (
        [
          'j_ceremonial',
          'j_ride_the_bus',
          'j_green_joker',
          'j_red_card',
          'j_flash',
          'j_trousers',
        ].includes(id)
      )
        initialState.mult ??= 0
      if (['j_runner', 'j_square', 'j_castle', 'j_wee'].includes(id)) initialState.chips ??= 0
      return {
        type: 'Joker',
        cost,
        rarity: entry.rarity,
        copyable: entry.compat.blueprint_brainstorm,
        stickers,
        initialState: Object.keys(initialState).length ? initialState : undefined,
      }
    }
    case 'consumables': {
      const [minTargets, maxTargets] = consumableTargets(id)
      const needsHand =
        minTargets > 0 ||
        ['c_familiar', 'c_grim', 'c_incantation', 'c_sigil', 'c_ouija', 'c_immolate'].includes(id)
      const hand = hands.get(id)
      return {
        type,
        cost: entry.buy_price ?? 0,
        packOnly: entry.buy_price === null,
        minTargets,
        maxTargets,
        needsHand,
        ...(type === 'Planet'
          ? {
              handName: hand.id,
              levelChips: hand.level_chips,
              levelMult: hand.level_mult,
              requiresPlayed: hand.secret,
            }
          : {}),
      }
    }
    case 'vouchers':
      return {
        type: 'Voucher',
        cost,
        tier: entry.tier,
        prerequisite: entry.prerequisite ? vouchers.get(entry.prerequisite) : null,
      }
    case 'tags':
      return { type: 'Tag', minAnte: entry.min_ante }
    case 'packs':
      return {
        type: 'Pack',
        cost,
        category: entry.category,
        size: entry.size,
        cardsShown: entry.cards_shown,
        choose: entry.choose,
        weight: entry.weight,
      }
    case 'modifiers':
      return {
        type: 'Modifier',
        field: entry.group === 'stickers' ? 'stickers' : entry.group.slice(0, -1),
      }
    default:
      throw Error('待核对的图鉴类别 ' + group)
  }
}

let total = 0
for (const group of Object.keys(pokerCatalogCounts)) {
  const rows = JSON.parse(read('catalog/' + group + '.json'))
  const entries = source(group)
  assert.deepEqual(
    rows.map((r) => r.id),
    entries.map((r) => r.id),
    group + ' 条目与引擎不一致',
  )
  for (const [index, row] of rows.entries()) {
    for (const [key, value] of Object.entries(fields(group, entries[index]))) {
      assert.deepEqual(row[key], value, row.id + '.' + key)
    }
  }
  total += rows.length
  console.log(group, rows.length)
}
const bases = Array.from({ length: 10 }, (_, i) => getBaseAnteChips(i - 1, 'stake_white'))
const line = read('rules/interactions.md')
  .split('\n')
  .find((s) => s.startsWith('| 基数 |'))
assert.deepEqual(
  line
    .split('|')
    .slice(2, -1)
    .map((s) => Number(s.replaceAll(',', ''))),
  bases,
)
console.log(
  '任务包第 ' + POKER_TASK_VERSION + ' 版，已核对 ' + total + ' 条图鉴的 ID、结构化参数及底注基数。',
)
