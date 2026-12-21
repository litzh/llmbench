import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { serve } from '../packages/engine/local/server.ts'
import { example } from '../packages/engine/switchrun/duel/service/sdk.ts'
import { Store } from '../packages/engine/local/store.ts'
import { arenas } from '../packages/engine/switchrun/duel/maps.ts'
import { check } from '../packages/engine/switchrun/duel/service/runner.ts'

test('Arena 只向当前会话提供任务和实测数据，按键可复验，关闭后撤销访问', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'arena-test-'))
  const app = await serve(root, 0)
  t.after(async () => {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  })
  const url = app.origin
  const api = url + '/admin/sessions'
  const headers = { Authorization: 'Bearer ' + app.db.admin }
  const create = async (name: string) =>
    (await fetch(api, { headers, method: 'POST', body: JSON.stringify({ name }) })).json()
  const a = await create('first'),
    b = await create('second')
  const session = a.taskUrl.slice(0, -5),
    other = b.taskUrl.slice(0, -5)
  const post = (path: string, body = example) => fetch(session + path, { method: 'POST', body })
  assert.equal((await fetch(api)).status, 401)
  assert.equal(
    (await fetch(api, { headers: { ...headers, Origin: 'https://invalid.example' } })).status,
    403,
  )
  assert.equal((await fetch(session + '/admin/sessions')).status, 404)
  assert.match(await (await fetch(a.taskUrl)).text(), /--data-binary/)
  assert.equal(
    (
      await fetch(url + '/rules', {
        headers: { Authorization: 'Bearer ' + session.split('/').pop() },
      })
    ).status,
    200,
  )
  assert.doesNotMatch(await (await fetch(session + '/sdk')).text(), /function choices|from ['"]/)
  assert.equal((await post('/check')).status, 200)
  assert.equal((await post('/test?map=x')).status, 400)
  assert.equal((await post('/test', ' '.repeat(512 * 1024 + 1))).status, 413)
  const r = await (await post('/test?map=bridges&opponent=Racer')).json()
  assert.equal((await post('/test')).status, 409)
  await app.db.queue
  const path = '/results/' + r.testId
  const report = await (await fetch(session + path)).json()
  assert.equal(report.status, 'completed', report.error)
  assert.deepEqual(
    report.matches.map((m: { side: number }) => m.side),
    [0, 1],
  )
  assert.equal(report.points, 3 * report.wins + report.draws)
  assert.equal(await (await fetch(session + path + '/source')).text(), example)
  const replay = report.matches[0].replay
  const race = await (await fetch(session + replay + '?from=1&to=5')).json()
  assert.equal(race.history.length, 5)
  assert.equal(race.end.frame, report.matches[0].frames)
  for (const item of [path, path + '/source', replay])
    assert.equal((await fetch(other + item)).status, 404)
  assert.equal((await post('/submit', JSON.stringify({ testId: r.testId }))).status, 409)
  assert.equal((await fetch(api + '/' + a.id + '/close', { headers, method: 'POST' })).status, 200)
  assert.equal((await fetch(session + path)).status, 401)
  assert.equal((await fetch(api + '/' + a.id + path, { headers })).status, 200)
  assert.equal((await fetch(other + '/results')).status, 200)
  const upload = await fetch(other + '/test', { method: 'POST', body: example })
  assert.equal(upload.status, 202)
  await fetch(api + '/' + b.id + '/close', { headers, method: 'POST' })
  await app.db.queue
  const cancelled = await (await fetch(api + '/' + b.id + '/results', { headers })).json()
  assert.equal(cancelled[0].status, 'failed')
  assert.match(cancelled[0].error, /关闭/)
})

test('Arena 单独执行参赛策略，拒绝非法按键、异步、超时和宿主 API', async () => {
  const run = (body: string) =>
    check(
      'export function init(){}; export function act(){' + body + '}',
      arenas[0],
      new AbortController().signal,
    )
  await assert.rejects(run('return [3,1,1,1,1,1]'), /按键/)
  await assert.rejects(run('return Promise.resolve([])'), /数组/)
  await assert.rejects(run('while(true){}'), /超时/)
  await assert.rejects(
    run('const start=Date.now(); while(Date.now()-start<100){}; return [0,0,0,0,0,0]'),
    /30 ms|超时/,
  )
  await assert.rejects(run('return process.env'), /process/)
  await assert.rejects(run('return fetch("http://localhost")'), /fetch/)
  await assert.rejects(
    check("import 'node:fs';" + example, arenas[0], new AbortController().signal),
    /只能导入/,
  )
})

test('Arena 提交校验所选版本，保留原文，重启后仍只读且导出不含凭据', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'arena-freeze-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new Store(root)
  const s = store.create('test')
  const report = store.test(s, example, new URLSearchParams())
  await store.queue
  assert.equal(report.status, 'completed', report.error)
  assert.equal(report.completed, 18)
  assert.equal(report.decisionClock, 'cpu')
  assert.ok(report.matches!.every((game) => game.maxMs > 0 && game.maxMs <= 30))
  const file = join(store.dir(s, report), 'agent.ts')
  writeFileSync(file, 'other source')
  assert.throws(() => store.submit(s, report.testId), /摘要/)
  writeFileSync(file, example)
  const other = store.test(s, 'throw Error("invalid")', new URLSearchParams())
  await store.queue
  assert.equal(other.status, 'failed')
  assert.throws(() => store.submit(s, other.testId), /完整|全部/)
  const frozen = store.submit(s, report.testId)
  assert.equal(frozen.sha256, report.sha256)
  const reloaded = new Store(root)
  const saved = reloaded.sessions[0]
  assert.deepEqual(saved.final, frozen)
  assert.equal(readFileSync(join(root, 'sessions', s.meta.id, 'final/agent.ts'), 'utf8'), example)
  assert.throws(() => reloaded.submit(saved, report.testId), /冻结/)
  assert.throws(() => reloaded.test(saved, example, new URLSearchParams()), /冻结/)
  const archive = unzipSync(reloaded.archive(saved))
  assert.equal(strFromU8(archive['agent.ts']), example)
  assert.equal(Object.keys(archive).length, 21)
  for (const file of Object.values(archive)) assert.ok(!strFromU8(file).includes(s.meta.token))
})
