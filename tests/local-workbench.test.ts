import { exerciseAgentWorkspace } from './agent-workspace.ts'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { presetForTier } from '@llmbench/harness'
import { readResults } from '@llmbench/experiments'
import { Workspace } from '@llmbench/local/workspace'
import { serve } from '../apps/console/server.ts'
import type { WorkbenchState } from '@llmbench/local/workbench'

function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'bench-05-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const config = presetForTier('L4')
const demo = {
  draft: { base: '', profile: '', options: { model: '' } },
  scenarioId: '',
  mode: 'demo',
  systemPrompt: '',
  config,
}
async function service(t: TestContext) {
  const root = temp(t)
  const app = await serve(root, 0, [], 'local', resolve('.'))
  t.after(() => app.close())
  const url = app.origin + '/admin/workspace/'
  const headers = { Authorization: 'Bearer ' + app.db.admin }
  const post = async (action: string, payload: unknown = {}) => {
    const result = await fetch(url + action, {
      method: 'POST',
      headers,
      body: payload instanceof Uint8Array ? new Uint8Array(payload) : JSON.stringify(payload),
    })
    if (!result.ok) throw Error(await result.text())
    return result
  }
  const call = async (action: string, payload?: unknown) =>
    (await post('core/' + action, payload)).json()
  const state = async (): Promise<WorkbenchState> => call('state')
  return { root, app, url, headers, post, call, state }
}
async function until(check: () => boolean) {
  const until = Date.now() + 15000
  while (Date.now() < until && !check()) await wait(25)
  assert.ok(check())
}

test('工作区事务、快照恢复、保留上限和损坏检测', async (t) => {
  const root = temp(t)
  const db = new Workspace(root, '.')
  t.after(() => db.close())
  const original = { blob: 'a'.repeat(20000) }
  db.put('test', 'file', original)
  db.put('test', 'copy', original)
  assert.equal(readdirSync(join(root, 'blobs')).length, 1)
  assert.throws(() =>
    db.transaction(() => {
      db.put('test', 'file', 'changed')
      db.transaction(() => db.remove('test', 'copy'))
      throw Error()
    }),
  )
  assert.deepEqual(db.get('test', 'file'), original)
  assert.deepEqual(db.get('test', 'copy'), original)
  db.protect('sensitive-mock-key')
  assert.throws(() => db.put('test', 'auth', { key: 'sensitive-mock-key' }), /凭据/)
  const name = db.backup()
  db.remove('test', 'file')
  db.remove('test', 'copy')
  db.backup()
  const snapshot = join(root, 'backups', name)
  const restored = new Workspace(snapshot, '.')
  assert.deepEqual(restored.get('test', 'file'), original)
  writeFileSync(join(snapshot, 'blobs', readdirSync(join(snapshot, 'blobs'))[0]), 'corrupt')
  assert.throws(() => restored.get('test', 'file'), /损坏/)
  restored.close()
  for (let i = 0; i < 10; i++) db.backup()
  assert.equal(db.backups().length, 10)
})

test('工作台拒绝非管理员和跨域访问，离线六题可逐条复判并与 v0.4 ZIP 互通', async (t) => {
  const { app, url, call, post, headers, state } = await service(t)
  assert.equal((await fetch(url + 'core/state', { method: 'POST' })).status, 401)
  assert.equal(
    (await fetch(url + 'core/events', { headers: { Authorization: 'Bearer ' + 'a'.repeat(64) } }))
      .status,
    401,
  )
  assert.equal(
    (
      await fetch(url + 'core/state', {
        method: 'POST',
        headers: { ...headers, Origin: 'https://invalid.example' },
      })
    ).status,
    403,
  )
  const ids = (await state()).catalog.questions.slice(0, 6).map((q) => q.id)
  await call('set', { ids, title: '测试题组' })
  await call('plan', { ids, title: '测试方案', setup: demo })
  const id = await call('batch', { ids, title: '测试批次', setup: demo })
  await until(() => !app.work.interactive.active(id))
  const { rows, runs, sets, plans } = await state()
  assert.equal(sets.length, 1)
  assert.equal(plans.length, 1)
  assert.equal(rows.length, 6)
  assert.equal(runs[0].state, 'completed')
  assert.ok(rows.every((a) => app.work.db.source(a.id) === 'demo' && a.evaluation?.grade?.passed))
  await call('regrade', { id: rows[0].id })
  assert.equal(app.work.db.load(rows[0].id).evaluations.length, 2)
  const zip = new Uint8Array(
    await (
      await post('core/export', {
        ids: rows.map((r) => r.id),
        options: { traces: true, programs: true, prompts: true },
      })
    ).arrayBuffer(),
  )
  assert.equal((await readResults(zip)).records.length, 6)
  const other = await service(t)
  assert.equal((await other.call('inspect', zip)).added, 6)
  assert.equal((await other.state()).rows.length, 0)
  assert.equal((await other.call('import', zip)).mismatch, 0)
  assert.equal((await other.call('inspect', zip)).duplicate, 6)
  assert.equal(other.app.work.db.source(rows[0].id), 'imported')
  await assert.rejects(other.call('batch', { id, ids, setup: demo }), /只读/)
})

test('手动作答跨页面等待，只接收当前步骤一次；服务重启中断未交卷的测试', async (t) => {
  const { app, root, call, state } = await service(t)
  const id = await call('batch', { ids: ['Q0001', 'Q0002'], setup: { ...demo, mode: 'manual' } })
  await until(() => !!app.work.interactive.status()[0]?.pending)
  const token = (await state()).activities[0].pending!.token
  const reply = { id, token, answer: { text: '233168' } }
  await call('answer', reply)
  await assert.rejects(call('answer', reply), /过期/)
  await until(() => !!app.work.interactive.status()[0]?.pending)
  const { rows } = await state()
  assert.equal(rows.length, 2)
  assert.ok(rows.some((r) => r.questionId === 'Q0001' && r.evaluation?.grade?.passed))
  const backup = await call('backup')
  const db = new Workspace(join(root, 'workspace', 'backups', backup), resolve('.'))
  t.after(() => db.close())
  await db.recover()
  assert.equal(db.library().runs[0].state, 'interrupted')
  const restored = db.library().rows.find((r) => r.questionId === 'Q0002')!
  assert.equal(restored.status, 'interrupted')
  assert.equal(db.source(restored.id), 'manual')
  await call('stop', { id })
})

test(
  '本地 Agent 流式对话、刷新续聊、手动批次和备份面板',
  { skip: process.env.LLMBENCH_BROWSER !== '1', timeout: 45000 },
  async (t) => {
    const { chromium } = await import('@playwright/test')
    const { app, root, post, state } = await service(t)
    const requests: string[] = []
    const secret = 'mock-local-credential'
    const server = createServer(async (req, res) => {
      const parts: Buffer[] = []
      for await (const part of req) parts.push(part)
      requests.push(Buffer.concat(parts).toString())
      assert.equal(req.headers.authorization, 'Bearer ' + secret)
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const send = (text: string, finish: string | null) =>
        res.write(
          'data: ' +
            JSON.stringify({
              choices: [{ index: 0, delta: { content: text }, finish_reason: finish }],
            }) +
            '\n\n',
        )
      send('模拟应答', null)
      await wait(450)
      send('第' + requests.length + '轮', 'stop')
      res.end('data: [DONE]\n\n')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      server.close()
      server.closeAllConnections()
    })
    const addr = server.address()
    assert.ok(addr && typeof addr === 'object')
    const provider = await (
      await post('matrix/provider', {
        provider: { name: '测试连接', base: 'http://127.0.0.1:' + addr.port, credential: 'memory' },
        key: secret,
      })
    ).json()
    const model = await (
      await post('matrix/model', { provider, name: '模型', options: { model: 'test-model' } })
    ).json()
    assert.ok(!JSON.stringify(await state()).includes(secret))
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_BIN,
      chromiumSandbox: true,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    const issues: string[] = []
    page.on('pageerror', (e) => issues.push(e.message))
    page.on('request', (r) => {
      if (!r.url().startsWith(app.origin) && r.url().startsWith('http')) issues.push(r.url())
    })
    page.setDefaultTimeout(6500)
    await page.goto(app.origin + '/#key=' + app.db.admin)
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await click('选择模型')
    await page.getByLabel('本地模型').selectOption(model)
    await page.getByLabel('设为新对话默认配置').check()
    await click('应用设置')
    await page.locator('dialog[open]').waitFor({ state: 'hidden' })
    const send = async (text: string) => {
      await page.getByRole('textbox', { name: '消息', exact: true }).fill(text)
      await click('发送消息')
    }
    await send('第一条')
    await page.getByText('模拟应答', { exact: true }).waitFor()
    await page.reload()
    await page.getByText('模拟应答第1轮', { exact: true }).waitFor()
    await send('下一条')
    await page.getByText('模拟应答第2轮', { exact: true }).waitFor()
    assert.equal(requests.length, 2)
    assert.ok(requests[1].includes('第一条'))
    assert.ok(!JSON.stringify(await page.evaluate(() => localStorage)).includes(secret))
    for (const file of readdirSync(join(root, 'workspace'), {
      recursive: true,
      withFileTypes: true,
    })) {
      if (file.isFile())
        assert.equal(readFileSync(join(file.parentPath, file.name)).includes(secret), false)
    }
    await click('题库')
    await page.getByLabel('选择 Q0001').check()
    await click('配置并测试')
    await click('手动调试')
    await click('开始测试')
    await page.getByRole('button', { name: '最终文本', exact: true }).waitFor()
    await page.reload()
    await click('最终文本')
    await page.getByLabel('最终答案').fill('233168')
    await click('提交最终文本')
    await page.getByRole('button', { name: '比较成绩', exact: true }).waitFor()
    await click('系统与数据')
    await click('立即备份')
    await page.getByText(/已创建备份/).waitFor()
    assert.deepEqual(issues, [])
  },
)

test(
  '本地 Agent 设置、工具调用、中止与重开回放',
  {
    skip: process.env.LLMBENCH_BROWSER !== '1',
    timeout: 30000,
  },
  async (t) => {
    const { chromium } = await import('@playwright/test')
    const { app } = await service(t)
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_BIN,
      chromiumSandbox: true,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    await page.goto(app.origin + '/#key=' + app.db.admin)
    await exerciseAgentWorkspace(page)
  },
)
