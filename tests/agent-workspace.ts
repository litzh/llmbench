import type { Page } from '@playwright/test'

// Both applications exercise the same Agent UI with their real persistence and runtime adapters.
export async function exerciseAgentWorkspace(page: Page) {
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const manual = page.locator('.wh-manual')
  await click('从测试项目新建')
  await page.getByRole('button', { name: /有状态黑盒/ }).click()
  await click('打开对话设置')
  await page.getByRole('tab', { name: '上下文', exact: true }).click()
  await page.getByLabel('历史策略').selectOption('window')
  await page.getByLabel('保留最近轮次').fill('2')
  await click('应用设置')
  await click('手动调试')
  await click('开始手动调试')
  await manual.getByLabel('工具 1', { exact: true }).selectOption('act')
  await manual.getByLabel('调用参数 1').fill('{"input":"A"}')
  await manual.getByRole('button', { name: '执行本轮' }).click()
  await manual
    .getByText(/第 2 轮/)
    .first()
    .waitFor()
  await click('中止运行')
  await manual.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '再次测试' }).waitFor()
  await page.reload()
  await click('查看轨迹')
  await page
    .getByLabel('Agent 检查器', { exact: true })
    .locator('.wh-turn-details')
    .first()
    .waitFor()
  await click('关闭检查器')
  await click('打开对话设置')
  await page.getByRole('tab', { name: '上下文', exact: true }).click()
  await page.locator('input[value="2"]').and(page.getByLabel('保留最近轮次')).waitFor()
}
