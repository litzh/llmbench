import { test, expect, type Page } from '@playwright/test'
import { selectionVersion } from '../../packages/engine/blackbox/version.ts'
const url = 'benchmarks/blackbox/'
async function open(page: Page) {
  await page.goto(url)
  await page.locator('astro-island:not([ssr])').waitFor()
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
test('从首页和新建实验进入黑盒', async ({ page }) => {
  await page.goto('./')
  await page.locator('.benchmark[href$="/blackbox/"]').click()
  await page.locator('astro-island:not([ssr])').waitFor()
  await expect(button(page, '调用 F')).toBeVisible()
  await button(page, '新建实验').click()
  await page.getByRole('dialog').getByText('BlackBox 黑盒解谜').click()
  await expect(page.getByRole('dialog', { name: '模型测试' })).toBeVisible()
  await expect(page.getByLabel('测试范围')).toHaveValue('01')
  const questions = await (await page.request.get('data/blackbox/questions.json')).json()
  const total = questions.length
  await expect(page.locator('.bx-list button > span')).toHaveText(
    questions.map((q: { id: string }) => q.id),
  )
  await expect(page.getByLabel('测试范围').locator('option')).toHaveCount(total + 2)
  await expect(page.getByLabel('测试范围').locator('option[value="featured"]')).toHaveText(
    '精选题组 · 10 题',
  )
  await expect(page.getByLabel('测试范围').locator('option[value="all"]')).toHaveText(
    '全部例题 · ' + total + ' 题',
  )
  await button(page, '关闭').click()
  await button(page, '题面与提示词').click()
  await expect(page.getByRole('dialog')).toContainText('大概率是错误的')
})
test('手动试玩保留进度、关卷后拒绝追加查询、逐题判分', async ({ page }) => {
  await open(page)
  await expect(page.locator('.bx-heading')).toContainText('奇怪的数字')
  await expect(button(page, '领取试卷')).toBeDisabled()
  await button(page, '调用 F').click()
  await expect(button(page, '领取试卷')).toBeEnabled()
  await page.locator('.bx-list').getByText('数字机器').click()
  await page.getByLabel('查询输入').fill('10,3')
  await button(page, '调用 F').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByLabel('查询输入').fill('2,2,2')
  await button(page, '调用 F').click()
  await expect(page.locator('.bx-log')).toContainText('[3, 3]')
  await page.getByText('图案发生器', { exact: false }).first().click()
  await page.getByLabel('图 A 第1行第1列').click()
  await button(page, '调用 F').click()
  await expect(page.locator('.bx-log .bx-grid')).toHaveCount(3)
  await page.locator('.bx-list').getByText('数字机器').click()
  await expect(page.locator('.bx-input')).toContainText('11 / 12')
  await button(page, '领取试卷').click()
  await button(page, '确认领卷').click()
  await expect(button(page, '调用 F')).toHaveCount(0)
  for (const [i, value] of ['3,2,2', '[5,4,2,2,1]', '4 4 1 1 1 1', '5,1,1,1,1,1,1'].entries())
    await page.getByLabel('第 ' + (i + 1) + ' 个答案').fill(value)
  await button(page, '提交答案').click()
  await expect(page.getByText('答案正确 4 / 4')).toBeVisible()
  await expect(page.getByText(/把输入画成柱状图/)).toBeVisible()
  await button(page, '下一题').click()
  await expect(page.locator('.bx-heading')).toContainText('图案发生器')
})
test('窄屏所有题目和作答界面可用，耗尽额度自动领卷', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await open(page)
  const total = await page.locator('.bx-list button').count()
  expect(total).toBeGreaterThan(0)
  for (let i = 0; i < total; i++) {
    await page.locator('.bx-list button').nth(i).click()
    await button(page, '调用 F').click()
    await expect(page.locator('.bx-log')).toBeVisible()
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
    if ((await page.locator('.bx-heading').innerText()).includes('图案发生器')) {
      for (let n = 1; n < 10; n++) await button(page, '调用 F').click()
    } else if (await button(page, '领取试卷').count()) {
      await button(page, '领取试卷').click()
      await button(page, '确认领卷').click()
    }
    await expect(page.locator('.bx-answer')).toHaveCount(4)
    expect(
      await page.locator('.bx-main').evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1)
  }
})
test('按构建产物核验各题的默认试卷和手动评分', async ({ page }) => {
  await open(page)
  const questions = await (await page.request.get('data/blackbox/questions.json')).json()
  const keys = await (await page.request.get('data/blackbox/scoring.json')).json()
  for (const [i, q] of questions.entries()) {
    if (q.type === 'tiles') continue
    await page.locator('.bx-list button').nth(i).click()
    if (await button(page, '领取试卷').isDisabled()) await button(page, '调用 F').click()
    await button(page, '领取试卷').click()
    await button(page, '确认领卷').click()
    for (const [j, { output }] of keys[q.id].tests.entries()) {
      const value = q.type === 'digits' ? output : JSON.stringify(output)
      await page.getByLabel('第 ' + (j + 1) + ' 个答案').fill(value)
    }
    await button(page, '提交答案').click()
    await expect(page.getByText('答案正确 4 / 4')).toBeVisible()
  }
})
test('试卷图案保持正方形，数字输入排除已查询用例并按替换项评分', async ({ page }) => {
  await open(page)
  const receive = async () => {
    await button(page, '领取试卷').click()
    await button(page, '确认领卷').click()
  }
  await page.locator('.bx-list').getByText('黑色方块').click()
  await receive()
  for (const width of [1440, 360]) {
    await page.setViewportSize({ width, height: 900 })
    const rows = await page.locator('.bx-answer').evaluateAll((rows) =>
      rows.map((row) => {
        const grid = row.querySelector('.bx-grid')!.getBoundingClientRect()
        return {
          width: grid.width,
          height: grid.height,
          field: row.querySelector('input')!.getBoundingClientRect().left,
        }
      }),
    )
    expect(rows).toHaveLength(4)
    expect(new Set(rows.map((r) => r.field)).size).toBe(1)
    for (const r of rows) expect(r.width).toBe(r.height)
  }
  await page.locator('.bx-list').getByText('奇怪的数字').click()
  for (const value of ['1986', '666999']) {
    await page.getByLabel('查询输入').fill(value)
    await button(page, '调用 F').click()
  }
  await receive()
  await expect(page.locator('.bx-answer code')).toHaveText([
    '10086',
    '987654321',
    '446664',
    '123578',
  ])
  for (const [i, value] of ['5', '4', '3', '2'].entries())
    await page.getByLabel('第 ' + (i + 1) + ' 个答案').fill(value)
  await button(page, '提交答案').click()
  await expect(page.getByText('答案正确 4 / 4')).toBeVisible()
  await expect(page.locator('.bx-eval').filter({ hasText: '446664' })).toHaveCount(1)
  await expect(page.locator('.bx-list').getByText('奇怪的数字')).toContainText('4/4')
})
test('模型请求、程序隔离复测、实验回看和密钥保护', async ({ page }) => {
  let n = 0
  const bodies: any[] = []
  await page.route('**/chat/completions', async (route) => {
    const request = route.request()
    const body = request.postDataJSON()
    bodies.push(body)
    const index = n++
    const message =
      index < 3
        ? {
            tool_calls: [
              {
                type: 'function',
                id: 'tool_' + index,
                function: {
                  name: index === 2 ? 'get_tests' : 'query',
                  arguments: ['{"input":[3,3,1]}', '{"input":[1]}', '{}'][index],
                },
              },
            ],
          }
        : {
            content: JSON.stringify({
              answers: [
                [3, 3, 1, 1],
                [5, 4, 2, 2, 1],
                [4, 4, 1, 1, 1, 1],
                [5, 1, 1, 1, 1, 1, 1],
              ],
              rule: '统计每层方块数量。',
              solution:
                'function solve(x){if(String(x)==="1"||typeof fetch!=="undefined"||typeof document!=="undefined"||typeof postMessage!=="undefined")throw Error();return Array.from({length:Math.max(...x)},(_,i)=>x.filter(n=>n>i).length)}',
            }),
          }
    await route.fulfill({
      json: {
        choices: [{ message, finish_reason: index < 3 ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 20, completion_tokens: 30 },
      },
    })
  })
  await open(page)
  await page.locator('.bx-list').getByText('数字机器').click()
  await button(page, '模型测试').click()
  await page.getByLabel('服务地址').fill('http://127.0.0.1:4337/v1')
  await page.getByLabel('API Key').fill('fake-test-secret')
  await page.getByLabel('模型 ID').fill('local-test')
  await page.getByLabel('在此浏览器记住密钥').check()
  await page.getByLabel('预设名称').fill('本地黑盒')
  await page.getByText('高级设置', { exact: true }).click()
  await page.getByLabel('温度').fill('0.25')
  await page.getByLabel('思考模式').selectOption('enabled')
  await button(page, '保存预设').click()
  await button(page, '关闭').click()
  await button(page, '模型测试').click()
  await page.getByLabel('本地预设').selectOption('本地黑盒')
  await expect(page.getByLabel('API Key')).toHaveValue('fake-test-secret')
  await page.getByLabel('实验名称').fill('本次黑盒实验')
  await button(page, '开始测试').click()
  await expect(page.getByText('程序复测 64 / 64')).toBeVisible()
  expect(bodies).toHaveLength(4)
  expect(bodies[0]).toMatchObject({ temperature: 0.25, thinking: { type: 'enabled' } })
  expect(bodies[3].tool_choice).toBe('none')
  expect(bodies[0].messages).toHaveLength(1)
  expect(JSON.parse(bodies[1].messages.at(-1).content).output).toEqual([3, 2, 2])
  const sent = JSON.parse(bodies[3].messages.at(-1).content)
  expect(sent.tests).toHaveLength(4)
  expect(sent.tests[0]).toEqual([2, 4, 2])
  expect(sent.hidden).toBeUndefined()
  await expect(page.getByText('答案正确 4 / 4')).toBeVisible()
  await page.goto('lab/')
  await page.locator('.record a').filter({ hasText: '查看' }).click()
  await expect(page.getByText('程序复测 64 / 64')).toBeVisible()
  const file = page.waitForEvent('download')
  await button(page, '下载记录').click()
  const content = await (await file).createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of content) chunks.push(chunk)
  const exported = Buffer.concat(chunks).toString()
  expect(exported).not.toContain('fake-test-secret')
  const record = JSON.parse(exported)
  expect(record.name).toBe('本次黑盒实验')
  expect(record.schemaVersion).toBe(1)
  expect(record.puzzleSetVersion).toBeTruthy()
  expect(record.questions[0].title).toBe('数字机器')
  expect(record.questions[0].prompt).toBe(bodies[0].messages[0].content)
  expect(record.trials[0].grading.passed).toEqual(4)
  expect(record.trials[0].grading.items[0]).toEqual({ output: [3, 3, 1, 1], correct: true })
  expect(Object.keys(record.puzzleHashes)).toEqual(['02'])
  expect(record.trials[0].paper.tests).toEqual(sent.tests)
  expect(record.trials[0].paper.hidden).toHaveLength(64)
  expect(record.trials[0].paper.hidden).not.toContainEqual([1])
  record.id = 'b3d8c5bc-7229-4151-a102-6007bffc422d'
  record.name = '导入复测'
  record.trials[0].code.passed = 1
  record.trials[0].grading.passed = 0
  record.trials[0].grading.items[0].correct = false
  record.questions[0].title = '伪造题面'
  await page.goto('lab/')
  await page.locator('astro-island:not([ssr])').waitFor()
  const changed = structuredClone(record)
  changed.puzzleHashes['02'] = '0'.repeat(64)
  await page.getByLabel('导入实验').setInputFiles({
    name: 'wrong-version.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(changed)),
  })
  await expect(page.getByText(/导入失败/)).toBeVisible()
  await page.reload()
  await page.locator('astro-island:not([ssr])').waitFor()
  const edited = structuredClone(record)
  edited.trials[0].paper.tests[0] = [3, 3, 1]
  await page.getByLabel('导入实验').setInputFiles({
    name: 'edited.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(edited)),
  })
  await expect(page.getByText(/导入失败/)).toBeVisible()
  await page.getByLabel('导入实验').setInputFiles({
    name: 'test.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(record)),
  })
  await page.locator('.record').filter({ hasText: '导入复测' }).getByText('查看').click()
  await expect(page.getByText('程序复测 64 / 64')).toBeVisible()
  await expect(page.getByText('答案正确 4 / 4')).toBeVisible()
  await expect(page.locator('.bx-eval').nth(1)).toContainText('[2, 4, 2]')

  await expect(page.locator('.bx-heading')).toContainText('数字机器')
})
test('历史记录按原题面只读展示，不运行提交程序，不接收未标版本的文件', async ({ page }) => {
  const manifest = await selectionVersion(['99'], { '99': 'a'.repeat(64) })
  const record = {
    ...manifest,
    puzzleSetVersion: '2026.01.01',
    kind: 'blackbox',
    benchmark: 'blackbox',
    name: '归档的题目',
    model: 'k3-2-flash',
    id: crypto.randomUUID(),
    created: Date.now(),
    effort: 'high',
    timeout: 600,
    questions: [
      {
        id: '99',
        title: '已移除的题目',
        limit: 10,
        level: 3,
        description: '当时的题面',
        rule: '当时的规律',
        prompt: '当时的提示词',
        examples: [{ input: 3, output: 4 }],
      },
    ],
    trials: [
      {
        id: '99',
        seconds: 7,
        sealed: true,
        log: [{ input: 41, output: 42 }],
        attempts: Array(3).fill({ input: 11, output: 12 }),
        paper: { tests: [4, 5, 6, 7], hidden: Array.from({ length: 64 }, (_, i) => 100 + i) },
        submission: {
          answers: [5, 6, 7, 7],
          rule: '输入加一',
          solution: 'function solve() { throw Error("never run") }',
        },
        grading: {
          passed: 3,
          items: [5, 6, 7, 8].map((output) => ({ output, correct: output !== 8 })),
        },
        code: { passed: 37 },
      },
    ],
  }
  const upload = async (data: unknown) =>
    page.getByLabel('导入实验').setInputFiles({
      name: 'archive.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    })
  const unversioned = {
    ...record,
    id: crypto.randomUUID(),
    name: '未标版本的记录',
    schemaVersion: undefined,
    puzzleSetVersion: undefined,
  }
  // Seed the previous database before the app opens it. Dexie version 1 uses IDB version 10.
  await page.goto('data/catalog.json')
  await page.evaluate(
    (item) =>
      new Promise<void>((resolve, reject) => {
        const db = indexedDB.open('llmbench-v1', 10)
        db.onerror = () => reject(db.error)
        db.onupgradeneeded = () => {
          const records = db.result.createObjectStore('records', { keyPath: 'id' })
          records.createIndex('created', 'created')
          records.put(item)
          records.put({ ...item, id: 'missing', questions: undefined })
          records.put({ ...item, id: 'empty', questions: [] })
          records.put({
            id: 'work',
            kind: 'html',
            name: '本地作品',
            created: 1,
            benchmark: 'cast-infinity',
          })
        }
        db.onsuccess = () => {
          db.result.close()
          resolve()
        }
      }),
    unversioned,
  )
  await page.goto('lab/')
  await expect(page.locator('.record')).toHaveCount(2)
  const keys = await page.evaluate(
    () =>
      new Promise<IDBValidKey[]>((resolve, reject) => {
        const db = indexedDB.open('llmbench-v1')
        db.onerror = () => reject(db.error)
        db.onsuccess = () => {
          const all = db.result.transaction('records').objectStore('records').getAllKeys()
          all.onsuccess = () => resolve(all.result)
          all.onerror = () => reject(all.error)
          db.result.close()
        }
      }),
  )
  expect(keys).toEqual([unversioned.id, 'work'])
  await upload({ ...unversioned, id: crypto.randomUUID() })
  await expect(page.getByText(/导入失败，黑盒记录缺少版本号/)).toBeVisible()
  await expect(page.locator('.record')).toHaveCount(2)
  const unsupported = page.locator('.record').filter({ hasText: unversioned.name })
  await expect(unsupported).toContainText('不支持的版本')
  await expect(unsupported.getByRole('link')).toHaveCount(0)
  await unsupported.getByRole('button', { name: '详情' }).click()
  await expect(button(page, '导出')).toBeVisible()
  await expect(button(page, '删除')).toBeVisible()
  await button(page, '关闭').click()
  const workers: string[] = []
  page.on('worker', (w) => workers.push(w.url()))
  await upload(record)
  await expect(page.getByText(/已导入历史记录/)).toBeVisible()
  const row = page.locator('.record').filter({ hasText: '归档的题目' })
  await expect(row).toContainText('2026.01.01')
  await expect(row.locator('.name')).toHaveText('归档的题目')
  await expect(row).toContainText('Kimi-K3.2-Flash (high)')
  await row.getByText('只读查看').click()
  await expect(page.locator('.bx-heading')).toContainText('已移除的题目')
  await expect(page.locator('.bx-heading .teal')).toHaveText('Kimi-K3.2-Flash (high)')
  await expect(page.getByLabel('本机实验').locator('option')).toHaveCount(2)
  await expect(page.getByText(/历史版本 · 只读/)).toBeVisible()
  await expect(page.getByText('答案正确 3 / 4')).toBeVisible()
  await expect(page.getByText('程序复测 37 / 64')).toBeVisible()
  await expect(page.locator('.bx-log')).toContainText('42')
  await expect(page.getByText('当时的规律')).toBeVisible()
  await expect(page.locator('.bx-eval .miss')).toHaveCount(1)
  await expect(button(page, '模型测试')).toHaveCount(0)
  await expect(button(page, '调用 F')).toHaveCount(0)
  await page.getByText('查看提交代码').click()
  await expect(page.getByText(/never run/)).toBeVisible()
  await button(page, '题面与提示词').click()
  await expect(page.getByRole('dialog')).toContainText('当时的提示词')
  await button(page, '关闭').click()
  await page.reload()
  await expect(page.getByText('程序复测 37 / 64')).toBeVisible()
  expect(workers).toHaveLength(0)
  await button(page, '手动试玩').click()
  await expect(button(page, '调用 F')).toBeVisible()
})
test('批量测试逐题隔离，复测异常保留直接答案，停止后不再发题', async ({ page }) => {
  await open(page)
  let requests = 0
  await page.route('**/chat/completions', async (route) => {
    const n = requests++
    const tools = route
      .request()
      .postDataJSON()
      .tools.map((t: { function: { name: string } }) => t.function.name)
    expect(tools).toEqual(n === 0 ? ['query'] : ['query', 'get_tests'])
    if (n === 3) {
      await new Promise((r) => setTimeout(r, 800))
      return route.abort()
    }
    const message =
      n < 2
        ? {
            tool_calls: [
              {
                type: 'function',
                id: String(n),
                function:
                  n === 0
                    ? { name: 'query', arguments: '{"input":808}' }
                    : { name: 'get_tests', arguments: '{}' },
              },
            ],
          }
        : {
            content: JSON.stringify({
              answers: [5, 0, 0, 0],
              rule: '测试',
              solution: 'function solve(){while(true){}}',
            }),
          }
    await route.fulfill({
      json: { choices: [{ message, finish_reason: n < 2 ? 'tool_calls' : 'stop' }] },
    })
  })
  await button(page, '模型测试').click()
  await page.getByLabel('测试范围').selectOption('all')
  await page.getByLabel('服务地址').fill('http://127.0.0.1:4337/v1')
  await page.getByLabel('模型 ID').fill('gemini-helium')
  await page.getByLabel('思考档位').fill('high')
  await button(page, '开始测试').click()
  await expect(page.locator('.bx-heading')).toContainText('数字机器')
  await button(page, '停止测试').click()
  await expect(page.getByText('答案正确 1 / 4')).toBeVisible()
  await expect(page.getByText('程序执行超时')).toBeVisible()
  await expect(page.getByText('工具测试单独计分')).toBeVisible()
  expect(requests).toBe(4)
  await expect(page.getByLabel('本机实验').locator('option:checked')).toContainText(
    'Gemini-Helium (high) · 全部例题',
  )
})
