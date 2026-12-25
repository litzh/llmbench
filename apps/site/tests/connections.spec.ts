import { test, expect, type Page } from '@playwright/test'

const storage = 'llmbench-connections-v1'
const fake = 'test-key-do-not-export'
const address = 'https://gateway.example/v1'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function setup(page: Page, id: 'mrbench' | 'blackbox') {
  await page.goto('benchmarks/' + id + '/')
  await page.locator('astro-island:not([ssr])').waitFor()
  await button(page, '模型测试').click()
  await expect(page.getByRole('dialog', { name: '模型测试' })).toBeVisible()
  await expect(page.getByLabel('本地预设')).toHaveValue('')
  await expect(page.getByLabel('服务地址')).toHaveValue('')
  await expect(page.getByLabel('模型 ID')).toHaveValue('')
  await expect(page.getByLabel('API Key')).toHaveValue('')
  await expect(page.getByLabel('在此浏览器记住密钥')).not.toBeChecked()
}
const stored = (page: Page) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]'), storage)

test('两个评测共享命名预设，手动选用，独立保留评测参数，可随时忘记密钥', async ({ page }) => {
  await setup(page, 'mrbench')
  const local = page.getByLabel('本地预设')
  const key = page.getByLabel('API Key')
  const remember = page.getByLabel('在此浏览器记住密钥')
  await page.getByLabel('服务地址').fill(address)
  await key.fill(fake)
  await page.getByLabel('预设名称').fill('工作模型')
  await page.getByLabel('模型 ID').fill('test-model')
  await page.getByLabel('思考档位').fill('high')
  await page.getByLabel('评测协议').selectOption('checkpoint')
  await page.getByLabel('并发数').fill('3')
  await page.getByLabel('每题限时').fill('125')
  await page.getByText('高级设置与费用').click()
  await page.getByLabel('温度').fill('0.4')
  await page.getByLabel('流式输出').uncheck()
  await button(page, '保存预设').click()
  expect(await stored(page)).toEqual([
    {
      name: '工作模型',
      base: address,
      options: expect.objectContaining({
        model: 'test-model',
        effort: 'high',
        temperature: 0.4,
        stream: false,
      }),
    },
  ])
  for (const k of ['timeout', 'protocol', 'concurrency', 'retries', 'rpm', 'inputPrice'])
    expect((await stored(page))[0].options).not.toHaveProperty(k)
  await setup(page, 'blackbox')
  await page.getByLabel('测试范围').selectOption('09')
  await page.getByLabel('每题限时').fill('90')
  await local.selectOption('工作模型')
  await expect(page.getByLabel('每题限时')).toHaveValue('90')
  await expect(page.getByLabel('测试范围')).toHaveValue('09')
  await expect(page.getByLabel('执行方式')).toHaveValue('逐题串行')
  await expect(page.getByLabel('评测协议')).toHaveValue('黑盒工具调用')
  await expect(key).toHaveValue('')
  await expect(page.getByLabel('模型 ID')).toHaveValue('test-model')
  await expect(page.getByLabel('思考档位')).toHaveValue('high')
  await page.getByText('高级设置', { exact: true }).click()
  await expect(page.getByLabel('温度')).toHaveValue('0.4')
  await expect(page.getByLabel('流式输出')).not.toBeChecked()
  await key.fill(fake)
  await remember.check()
  await expect(page.getByText(/明文/)).toBeVisible()
  expect(JSON.stringify(await stored(page))).not.toContain(fake)
  await page.getByLabel('预设名称').fill('新名字')
  await button(page, '更新预设').click()
  expect(await stored(page)).toHaveLength(1)
  await setup(page, 'mrbench')
  await local.selectOption('新名字')
  await expect(key).toHaveValue(fake)
  await expect(remember).toBeChecked()
  await expect(page.getByLabel('评测协议')).toHaveValue('strict')
  await expect(page.getByLabel('每题限时')).toHaveValue('600')
  await expect(page.getByLabel('并发数')).toHaveValue('1')
  await page.getByLabel('服务地址').fill('https://different.example/v1')
  await expect(key).toHaveValue('')
  await expect(remember).not.toBeChecked()
  await local.selectOption('')
  await expect(page.getByLabel('模型 ID')).toHaveValue('')
  await local.selectOption('新名字')
  await remember.uncheck()
  expect(JSON.stringify(await stored(page))).not.toContain(fake)
  await expect(key).toHaveValue(fake)
  await setup(page, 'blackbox')
  await local.selectOption('新名字')
  await expect(key).toHaveValue('')
  await key.fill(fake)
  await remember.check()
  await button(page, '更新预设').click()
  await button(page, '删除预设').click()
  await button(page, '确认删除预设').click()
  await expect(local).toHaveValue('')
  await expect(key).toHaveValue('')
  expect(await stored(page)).toEqual([])
})

test('已有预设按需读取，不继承测试协议，窄屏可用', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('./')
  await page.evaluate(
    (k) =>
      localStorage.setItem(
        k,
        JSON.stringify([
          {
            name: '原预设',
            base: 'https://legacy.example/v1',
            options: {
              model: 'existing',
              protocol: 'checkpoint',
              concurrency: 5,
              timeout: 60,
              thinking: 'enabled',
              maxTokens: 1024,
              streamUsage: false,
            },
          },
          {
            name: 'legacy.example · gemini-4-neon · high',
            base: 'https://legacy.example/v1',
            options: { model: 'gemini-4-neon', effort: 'high' },
          },
        ]),
      ),
    storage,
  )
  for (const id of ['mrbench', 'blackbox'] as const) {
    await setup(page, id)
    await page
      .getByLabel('本地预设')
      .selectOption({ label: 'legacy.example · Gemini-4-Neon (high)' })
    await expect(page.getByLabel('模型 ID')).toHaveValue('gemini-4-neon')
    await expect(page.getByLabel('预设名称')).toHaveValue('legacy.example · Gemini-4-Neon (high)')
    expect((await stored(page))[1].name).toBe('legacy.example · gemini-4-neon · high')
    await page.getByLabel('本地预设').selectOption('原预设')
    await expect(page.getByLabel('模型 ID')).toHaveValue('existing')
    await expect(page.getByLabel('每题限时')).toHaveValue('600')
    await page.locator('dialog summary').click()
    await expect(page.getByLabel('思考模式')).toHaveValue('enabled')
    await expect(page.getByLabel('输出上限 · 0 默认')).toHaveValue('1024')
    await expect(page.getByLabel('请求用量')).not.toBeChecked()
    await expect(page.getByLabel('评测协议')).toHaveValue(id === 'mrbench' ? 'strict' : '黑盒工具调用')
    expect(
      await page.locator('dialog').evaluate((d) => d.scrollWidth - d.clientWidth),
    ).toBeLessThanOrEqual(1)
    await expect(button(page, '开始测试')).toBeInViewport()
  }
})

test('黑盒连接检测使用独立的两轮工具请求，保留高级参数，未调用时不误报成功', async ({ page }) => {
  await setup(page, 'blackbox')
  const remaining = await page.locator('.bx-input b').innerText()
  const bodies: any[] = []
  await page.route('https://gateway.example/v1/chat/completions', async (route) => {
    const req = route.request()
    const body = req.postDataJSON()
    expect(req.headers().authorization).toBe('Bearer ' + fake)
    bodies.push(body)
    const call = bodies.length === 1
    const message = call
      ? {
          tool_calls: [
            { type: 'function', id: 'probe-id', function: { name: 'get_tests', arguments: '{}' } },
          ],
        }
      : { content: 'OK' }
    await route.fulfill({
      json: { choices: [{ message, finish_reason: call ? 'tool_calls' : 'stop' }] },
    })
  })
  await page.getByLabel('服务地址').fill(address)
  await page.getByLabel('模型 ID').fill('test-model')
  await page.getByLabel('API Key').fill(fake)
  await page.getByText('高级设置', { exact: true }).click()
  await page.getByLabel('思考模式').selectOption('enabled')
  await page.getByLabel('温度').fill('0.5')
  await page.getByLabel('输出上限 · 0 默认').fill('126')
  await page.getByLabel('输出上限字段').selectOption('max_tokens')
  await page.getByLabel('请求用量').uncheck()
  await button(page, '检测连接').click()
  await expect(page.getByText(/多轮工具往返成功/)).toBeVisible()
  expect(bodies).toHaveLength(2)
  expect(bodies[0].tools[0].function.name).toBe('get_tests')
  expect(bodies[1].messages[2]).toMatchObject({ role: 'tool', tool_call_id: 'probe-id' })
  expect(bodies[1]).toMatchObject({
    temperature: 0.5,
    max_tokens: 126,
    thinking: { type: 'enabled' },
    tool_choice: 'none',
  })
  expect(bodies[1].stream_options).toBeUndefined()
  expect(JSON.stringify(bodies)).not.toContain(fake)
  await button(page, '检测连接').click()
  await expect(page.getByRole('alert')).toContainText('未正确调用')
  expect(bodies).toHaveLength(3)
  await button(page, '关闭').click()
  await expect(page.locator('.bx-log')).toHaveCount(0)
  await expect(page.locator('.bx-input b')).toHaveText(remaining)
  expect(await stored(page)).toEqual([])
})

test('两个直达链接均打开空白模型测试，检测连接和保存预设前都会校验密钥', async ({ page }) => {
  for (const id of ['mrbench', 'blackbox']) {
    await page.goto('benchmarks/' + id + '/#test')
    const dialog = page.getByRole('dialog', { name: '模型测试' })
    await expect(dialog).toBeVisible()
    await expect(page.getByLabel('服务地址')).toHaveValue('')
    await page.getByLabel('服务地址').fill(address)
    await page.getByLabel('模型 ID').fill('private-model')
    await page.getByLabel('API Key').fill(fake)
    await page.getByLabel('预设名称').fill('copy-' + fake)
    await page.getByLabel('在此浏览器记住密钥').check()
    await button(page, '保存预设').click()
    await expect(page.getByRole('alert')).toContainText('密钥只可填写')
    await button(page, '检测连接').click()
    await expect(page.getByRole('alert')).toContainText('密钥只可填写')
    expect(await stored(page)).toEqual([])
    await button(page, '关闭').click()
  }
})

test('支持切换 OpenAI Responses / Gemini / Anthropic 协议、保存预设与连接检测', async ({ page }) => {
  await setup(page, 'mrbench')
  const api = page.getByLabel('接口协议')
  const base = page.getByLabel('服务地址')

  // 1. OpenAI Responses probe on MRBench
  await api.selectOption('openai-responses')
  await expect(base).toHaveAttribute('placeholder', 'https://api.openai.com/v1')
  await page.getByText('高级设置与费用').click()
  await expect(page.getByLabel('输出上限字段')).toHaveCount(0)
  await expect(page.getByLabel('请求用量')).toHaveCount(0)
  let respBody: any
  await page.route('https://resp.example/v1/responses', async (route) => {
    expect(route.request().headers().authorization).toBe('Bearer ' + fake)
    respBody = route.request().postDataJSON()
    await route.fulfill({
      json: {
        status: 'completed',
        output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'OK' }] }],
      },
    })
  })
  await base.fill('https://resp.example/v1')
  await page.getByLabel('API Key').fill(fake)
  await page.getByLabel('模型 ID').fill('gpt-5')
  await page.getByLabel('思考档位').fill('high')
  await page.getByLabel('预设名称').fill('Responses 预设')
  await button(page, '保存预设').click()
  await button(page, '检测连接').click()
  await expect(page.getByText(/连接正常/)).toBeVisible()
  expect(respBody.reasoning).toEqual({ effort: 'high' })
  expect(respBody.input[0].content[1].type).toBe('input_image')

  // 2. Gemini probe on BlackBox (two-turn tool roundtrip)
  await setup(page, 'blackbox')
  await page.getByLabel('本地预设').selectOption('Responses 预设')
  await expect(api).toHaveValue('openai-responses')
  await api.selectOption('gemini')
  await expect(base).toHaveAttribute('placeholder', 'https://generativelanguage.googleapis.com/v1beta')
  let gemTurn = 0
  await page.route('https://gem.example/v1beta/models/gemini-3-pro:streamGenerateContent?alt=sse', async (route) => {
    expect(route.request().headers()['x-goog-api-key']).toBe(fake)
    const body = route.request().postDataJSON()
    if (gemTurn++ === 0) {
      expect(body.toolConfig.functionCallingConfig.mode).toBe('AUTO')
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body:
          'data: ' +
          JSON.stringify({
            candidates: [
              { content: { role: 'model', parts: [{ functionCall: { name: 'get_tests', args: {} } }] }, finishReason: 'STOP' },
            ],
          }) +
          '\n\n',
      })
    } else {
      expect(body.toolConfig.functionCallingConfig.mode).toBe('NONE')
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body:
          'data: ' +
          JSON.stringify({
            candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' }],
          }) +
          '\n\n',
      })
    }
  })
  await base.fill('https://gem.example/v1beta')
  await page.getByLabel('API Key').fill(fake)
  await page.getByLabel('模型 ID').fill('gemini-3-pro')
  await button(page, '检测连接').click()
  await expect(page.getByText(/多轮工具往返成功/)).toBeVisible()

  // 3. Anthropic probe on BlackBox (includes browser CORS header)
  await api.selectOption('anthropic')
  await expect(base).toHaveAttribute('placeholder', 'https://api.anthropic.com/v1')
  let antTurn = 0
  await page.route('https://ant.example/v1/messages', async (route) => {
    const h = route.request().headers()
    expect(h['x-api-key']).toBe(fake)
    expect(h['anthropic-version']).toBe('2023-06-01')
    expect(h['anthropic-dangerous-direct-browser-access']).toBe('true')
    const body = route.request().postDataJSON()
    if (antTurn++ === 0) {
      expect(body.tool_choice).toEqual({ type: 'auto' })
      await route.fulfill({
        json: {
          content: [{ type: 'tool_use', id: 'tu_probe', name: 'get_tests', input: {} }],
          stop_reason: 'tool_use',
        },
      })
    } else {
      expect(body.tool_choice).toEqual({ type: 'none' })
      await route.fulfill({
        json: { content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' },
      })
    }
  })
  await base.fill('https://ant.example/v1')
  await page.getByLabel('API Key').fill(fake)
  await page.getByLabel('模型 ID').fill('claude-opus-4-6')
  await button(page, '检测连接').click()
  await expect(page.getByText(/多轮工具往返成功/)).toBeVisible()
})
