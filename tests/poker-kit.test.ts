import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { unzipSync } from 'fflate'
import { pokerCatalogCounts, pokerKit } from '@llmbench/publishing/poker'
import { pokerSeeds } from '../packages/engine/poker.ts'

test('模型任务包可复现，仅含分发文件，在空目录独立运行示例', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'poker kit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const kit = pokerKit()
  assert.deepEqual(kit, pokerKit())
  const files = unzipSync(kit)
  assert.deepEqual(Object.keys(files).sort(), [
    'GUIDE.md',
    'RULES.md',
    'catalog.mjs',
    'catalog/blinds.json',
    'catalog/consumables.json',
    'catalog/hands.json',
    'catalog/jokers.json',
    'catalog/modifiers.json',
    'catalog/packs.json',
    'catalog/tags.json',
    'catalog/vouchers.json',
    'check.mjs',
    'examples/agent.json',
    'examples/main.mjs',
    'fixtures/scenes.json',
    'process.mjs',
    'prompt.md',
    'rules/economy.md',
    'rules/interactions.md',
    'rules/items.md',
    'rules/jokers.md',
    'rules/scoring.md',
    'rules/shop.md',
    'test.mjs',
  ])
  const prompt = readFileSync(join(import.meta.dirname, '../content/benchmarks/poker-rogue/prompt.md'))
  assert.deepEqual(Buffer.from(files['prompt.md']), prompt)
  const seeds = new Set(pokerSeeds())
  assert.equal(pokerSeeds(true).length, 1000)
  assert.ok(pokerSeeds(true).every((s) => !seeds.has(s)))
  for (const seed of pokerSeeds(true)) seeds.add(seed)
  for (const [name, bytes] of Object.entries(files)) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    assert.doesNotMatch(
      text,
      /file:\/\/|\/(?:Users|home|private|tmp)\/|"(?:seed|drawPile|fullDeck|debug)"\s*:/,
    )
    for (const token of text.match(/[A-Z1-9]{7,8}/g) ?? []) assert.ok(!seeds.has(token))
    if (name.endsWith('.md')) {
      for (const [, target] of text.matchAll(/\]\(([^)]+)\)/g))
        assert.ok(files[join(dirname(name), target)], name + ' 找不到 ' + target)
    }
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes)
  }
  const result = spawnSync(process.execPath, ['check.mjs', './examples'], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 10000,
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /9 次决策/)
  assert.match(result.stdout, /2 次决策/)

  const catalog = (...args: string[]) =>
    spawnSync(process.execPath, ['catalog.mjs', ...args], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 5000,
    })
  const ids = ['c_sun', 'bl_window', 'Full House', 'j_blueprint', 'Buffoon:Normal']
  const found = catalog(...ids)
  assert.equal(found.status, 0, found.stderr)
  const entries = JSON.parse(found.stdout)
  assert.deepEqual(
    entries.map((r: { id: string }) => r.id),
    ids,
  )
  assert.deepEqual([entries[0].minTargets, entries[0].maxTargets], [1, 3])
  assert.equal(entries[1].slot, 2)
  assert.equal(entries[2].planetId, 'c_earth')
  assert.ok(catalog('unknown').status)
  const copy = () => catalog('--copy', './submission')
  assert.equal(copy().status, 0)
  assert.equal(copy().status, 0)
  const copied = join(dir, 'submission/catalog')
  for (const group of Object.keys(pokerCatalogCounts)) {
    const name = group + '.json'
    assert.deepEqual(readFileSync(join(copied, name)), Buffer.from(files['catalog/' + name]))
  }
  writeFileSync(join(copied, 'tags.json'), '[]')
  assert.match(copy().stderr, /未覆盖/)
  assert.equal(readFileSync(join(copied, 'tags.json'), 'utf8'), '[]')
})

test('图鉴的牌型、升级、前置条件与修饰字段可交叉查询', () => {
  const files = unzipSync(pokerKit())
  const rows = (group: string) =>
    JSON.parse(new TextDecoder().decode(files['catalog/' + group + '.json']))
  assert.equal(
    Object.values(pokerCatalogCounts).reduce((a, b) => a + b, 0),
    335,
  )
  const consumables = rows('consumables')
  const catalogIds = new Set(
    Object.keys(pokerCatalogCounts).flatMap((group) =>
      rows(group).map((item: { id: string }) => item.id),
    ),
  )
  for (const [file, bytes] of Object.entries(files)) {
    if (!file.endsWith('.md') && !file.startsWith('catalog/')) continue
    const references = new TextDecoder().decode(bytes).match(/\b(?:j|c|tag|bl|v|m|e)_[a-z0-9_]+/g) ?? []
    for (const id of references) assert.ok(catalogIds.has(id), file + ' 引用了未知条目 ' + id)
  }
  const table = new TextDecoder().decode(files['rules/scoring.md'])
  for (const h of rows('hands')) {
    const line = table.split('\n').find((s) => s.startsWith('| ' + h.id + ' |'))
    assert.ok(
      line?.endsWith(
        '| ' + h.baseChips + ' × ' + h.baseMult + ' | +' + h.levelChips + '、+' + h.levelMult + ' |',
      ),
      h.id,
    )
    const p = consumables.find((r: { id: string }) => r.id === h.planetId)
    assert.deepEqual(
      [p.type, p.handName, p.levelChips, p.levelMult, p.requiresPlayed],
      ['Planet', h.id, h.levelChips, h.levelMult, h.secret],
    )
  }
  const vouchers = rows('vouchers')
  for (const v of vouchers) {
    if (v.tier === 'Base') assert.equal(v.prerequisite, null)
    else assert.equal(vouchers.find((r: { id: string }) => r.id === v.prerequisite)?.tier, 'Base')
  }
  const modifiers = rows('modifiers')
  assert.equal(
    new Set(modifiers.map((m: { field: string; value: string }) => m.field + '/' + m.value)).size,
    20,
  )
  for (const p of rows('packs')) assert.equal(p.id, p.category + ':' + p.size)
})

test('选小盲注时和进商店后都能看见本底注首领，普通关不会提前触发首领效果', () => {
  const { regular } = JSON.parse(new TextDecoder().decode(unzipSync(pokerKit())['fixtures/scenes.json']))
  const initial = regular[0].observation
  assert.equal(initial.phase, 'BLIND_SELECT')
  assert.equal(initial.blinds[0].status, 'Current')
  assert.equal(initial.activeBlind, null)
  const boss = initial.blinds[2]
  assert.deepEqual(
    [boss.slot, boss.id, boss.status, boss.disabled, boss.targetScore],
    [2, 'bl_window', 'Upcoming', false, 600],
  )
  assert.equal(regular[1].observation.activeBlind.slot, 0)
  assert.equal(regular[3].observation.phase, 'SHOP')
  assert.deepEqual(regular[3].observation.blinds[2], boss)
})
