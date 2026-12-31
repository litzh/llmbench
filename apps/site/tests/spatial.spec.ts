import { structureIds, shortIds } from './structure-fixture'
import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import type { Catalog, Item } from '../src/lib/data'
import { spatialBanks, spatialPlan, modes, taskOptions } from '../src/lib/spatial'

function data<T>(path: string): T {
  return JSON.parse(readFileSync('dist/data/' + path + '.json', 'utf8'))
}

test('结构题只算一个 Q 号，各问题与输入按相同题号配对', () => {
  const banks = spatialBanks(data<Catalog>('catalog').benchmarks)
  const items = data<Item[]>('mrbench-structures/questions')
  const keys = data<Record<string, unknown>>('mrbench-structures/scoring')
  expect(banks.ids).toEqual(structureIds.map((id) => id.toLowerCase()))
  expect(new Set(banks.ids).size).toBe(banks.main.count)
  expect(spatialPlan(banks, banks.ids, ['original']).count).toBe(structureIds.length)
  expect(spatialPlan(banks, banks.ids, modes).count).toBe(structureIds.length * modes.length)
  for (const [task] of taskOptions) {
    for (const id of banks.ids) {
      const { jobs, complete } = spatialPlan(banks, [id], modes, task)
      if (
        !jobs.length &&
        !['combined', 'count', 'topology', 'discrimination', 'reconstruct'].includes(task)
      ) {
        expect(complete).toBeFalsy()
        continue
      }
      expect(complete).toBeTruthy()
      expect(jobs.map((j) => j.mode)).toEqual(modes)
      const variants = jobs.map((job) => items.find((x) => x.id === job.ids[0])!)
      expect(new Set(variants.map((x) => x.pairId))).toEqual(new Set([id]))
      for (const [i, x] of variants.entries()) {
        expect(banks.canonical.get(x.id)).toBe(id)
        expect(x.ability).toBe(task)
        expect(keys[x.id]).toEqual(keys[variants[0].id])
        expect(!!x.image).toBe(modes[i] !== 'dsl')
      }
    }
  }
  const subset = [banks.ids[0], banks.ids[4], banks.ids[8]]
  const plan = spatialPlan(banks, subset, ['original', 'dsl'], 'count')
  expect(plan.jobs.map((j) => j.ids.map((id) => banks.canonical.get(id)))).toEqual([subset, subset])
  expect(spatialPlan(banks, ['unknown'], ['original']).complete).toBeFalsy()
})
test('标签筛选、手动作答和复位后的几何差异', async ({ page }) => {
  await page.goto('benchmarks/mrbench/?case=Q0109')
  await expect(page.getByLabel('选择 Q0109')).toBeVisible()
  await page.getByLabel('标签', { exact: true }).selectOption('短结构')
  await expect(page.locator('.numbers button')).toHaveCount(shortIds.length)
  await page.getByRole('button', { name: '测试筛选结果 ' + shortIds.length + ' 题' }).click()
  await expect(page.getByLabel('测试范围').locator('option:checked')).toContainText(
    shortIds.length + ' 题',
  )
  await page.keyboard.press('Escape')
  await page.getByLabel('方块数').fill('7')
  await page.getByLabel('直角拐点数').fill('2')
  await page.getByRole('combobox', { name: '相同结构', exact: true }).selectOption('B')
  await page.getByRole('button', { name: '提交并看解析' }).click()
  await expect(page.getByRole('status')).toContainText('正确为 C')
  await expect(page.locator('.structure-pair svg')).toHaveCount(2)
  await expect(page.locator('.structure-try')).toContainText('移动 g')
  await page.getByRole('button', { name: 'D · 删块' }).click()
  await expect(page.locator('.structure-try')).toContainText('删除 g')
  await page.getByRole('button', { name: '再试一次' }).click()
  await expect(page.locator('.structure-pair')).toHaveCount(0)
  await page.getByLabel('预览问题').selectOption('count')
  await expect(page.locator('.question')).not.toContainText('match')
  await expect(page.locator('.questionImg img')).toHaveJSProperty('naturalHeight', 306)
  await page.getByLabel('预览输入').selectOption('dsl')
  await expect(page.locator('.projection-grid img')).toHaveCount(2)
  await page.getByText('测试本题').click()
  await expect(page.getByLabel('作答方式')).toHaveValue('count')
  await expect(page.getByLabel('投影坐标 DSL')).toBeChecked()
  await expect(page.getByLabel('双视图', { exact: true })).not.toBeChecked()
})
test('旧题及投影的链接可以追溯来源，缺失坐标时告知归档', async ({ page }) => {
  for (const id of ['03ceb6e55301e1a95772', 'c609ad20d9e97fbb33d7', 'Q0003']) {
    await page.goto('benchmarks/mrbench/?case=' + id)
    await expect(page.getByRole('status')).toContainText('关联结构 Q0109')
  }
  await page.goto('benchmarks/mrbench/?case=Q0091')
  await expect(page.getByRole('status')).toContainText('缺少完整坐标')
})
