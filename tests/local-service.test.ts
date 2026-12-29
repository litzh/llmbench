import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { serve } from '../apps/console/server.ts'
import { designer } from '@llmbench/local/designer'
import { solo } from '@llmbench/local/solo'
import { mrbench, loadMR } from '@llmbench/local/mrbench'
import { createBlackboxProject } from '@llmbench/local/blackbox'
import { loadBlackbox } from '@llmbench/publishing/blackbox'
import { arenaProject } from '@llmbench/local/arena'
import { poker } from '@llmbench/local/poker'
import { sha } from '@llmbench/common'

const blackbox = createBlackboxProject(await loadBlackbox())
const upload = (url: string, data: string | Uint8Array) =>
  fetch(url, { method: 'POST', body: typeof data === 'string' ? data : new Uint8Array(data) })
test('统一服务只展示本项目材料，制图验解、批内查重，MR 只交卷一次，归档可还原', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-'))
  const bytes = strToU8('fixture')
  const imageHash = await sha(bytes)
  const mr = mrbench(
    {
      id: 'mrbench',
      hash: 'v',
      suites: [{ id: 'sample', title: '精选', ids: ['one'], hash: 'sample' }],
    },
    {
      questions: ['one', 'two'].map((id) => ({
        id,
        prompt: '选字母',
        type: 'choice',
        image: id + '.png',
        imageHash,
      })),
      keys: { one: { answer: 'A', labels: ['A', 'B'] }, two: { answer: 'B', labels: ['A', 'B'] } },
    },
    () => bytes,
  )
  const app = await serve(dir, 0, [solo, designer, mr, blackbox, poker, arenaProject])
  t.after(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const admin = app.origin + '/admin'
  const headers = { Authorization: 'Bearer ' + app.db.admin }
  const create = (project: string, option?: string) =>
    fetch(admin + '/sessions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ project, name: 'sample', option }),
    })
  assert.equal((await fetch(admin + '/projects')).status, 401)
  assert.equal((await (await fetch(admin + '/projects', { headers })).json()).projects.length, 6)
  assert.equal((await create('cast-infinity')).status, 400)
  assert.equal((await create('mrbench', 'oops')).status, 400)
  const base = async (id: string) => (await (await create(id)).json()).taskUrl.slice(0, -5)
  const soloURL = await base('switchrun'),
    author = await base('switchrun-designer')
  assert.equal((await fetch(soloURL + '/kit')).status, 404)
  assert.equal((await fetch(soloURL + '/sdk')).status, 404)
  assert.equal((await fetch(author + '/maps')).status, 404)
  const kit = unzipSync(new Uint8Array(await (await fetch(author + '/kit')).arrayBuffer()))
  assert.ok(kit['sdk.ts'])
  assert.ok(!Object.keys(kit).some((k) => k.includes('private')))
  const example = await (await fetch(author + '/example')).json()
  const check = (data: unknown) => upload(author + '/check', JSON.stringify(data))
  assert.equal((await check(example)).status, 200)
  assert.equal((await check([example, { ...example, id: 'same' }])).status, 422)
  assert.equal((await check({ ...example, solution: [] })).status, 422)
  const zip = zipSync({
    'map.json': strToU8(JSON.stringify(example.map)),
    'solution.json': strToU8(JSON.stringify(example.solution)),
  })
  assert.equal((await upload(author + '/check?id=valid', zip)).status, 200)
  const trial = await (await upload(author + '/test?id=valid', zip)).json()
  await app.db.queue
  const scored = await (await fetch(author + '/results/' + trial.testId)).json()
  assert.equal(scored.filename, 'map.zip')
  assert.equal(scored.completed, 3)
  assert.ok(
    Buffer.from(
      await (await fetch(author + '/results/' + trial.testId + '/source')).arrayBuffer(),
    ).equals(zip),
  )
  assert.equal(
    (await upload(author + '/submit', JSON.stringify({ testId: trial.testId }))).status,
    201,
  )
  const id = app.db.sessions.find((s) => s.meta.project === 'switchrun-designer')!.meta.id
  const archive = unzipSync(
    new Uint8Array(
      await (await fetch(admin + '/sessions/' + id + '/archive', { headers })).arrayBuffer(),
    ),
  )
  assert.ok(Buffer.from(archive['map.zip']).equals(zip))
  assert.ok(archive['files/submission/valid/solution.json'])
  assert.equal(
    (await fetch(soloURL + '/results/' + trial.testId + '/files/submission/valid/map.json')).status,
    404,
  )
  const user = await (await create('mrbench', 'sample')).json()
  const url = user.taskUrl.slice(0, -5)
  const qs = await (await fetch(url + '/questions')).json()
  assert.equal(qs.length, 1)
  assert.ok(!('answer' in qs[0]))
  assert.equal((await fetch(url + '/images/two.png')).status, 404)
  assert.equal(await (await fetch(url + '/images/one.png')).text(), 'fixture')
  assert.equal((await fetch(url + '/scoring.json')).status, 404)
  const answers = '{"one":"A"}'
  const status = await (await upload(url + '/check', answers)).json()
  assert.deepEqual(status, await (await upload(url + '/check', '{"one":"B"}')).json())
  const r = await (await upload(url + '/test', answers)).json()
  await app.db.queue
  const result = await (await fetch(url + '/results/' + r.testId)).json()
  assert.equal(result.details.correct, 1)
  assert.equal((await fetch(author + '/results/' + r.testId)).status, 404)
  const again = await (await upload(url + '/test', '{"one":"B"}')).json()
  await app.db.queue
  assert.equal((await (await fetch(url + '/results/' + again.testId)).json()).status, 'failed')
  assert.equal((await upload(url + '/submit', JSON.stringify({ testId: r.testId }))).status, 201)
  const files = unzipSync(
    new Uint8Array(
      await (await fetch(admin + '/sessions/' + user.id + '/archive', { headers })).arrayBuffer(),
    ),
  )
  assert.equal(Buffer.from(files['answers.json']).toString(), answers)
  assert.equal((await upload(url + '/test', answers)).status, 409)
})

test(
  'Docker 全流程：六项真实 HTTP 发题、试跑、冻结和导出',
  { skip: process.env.LLMBENCH_DOCKER !== '1' },
  async (t) => {
    const root = resolve('runs')
    mkdirSync(root, { recursive: true })
    const folder = mkdtempSync(join(root, 'docker-test-'))
    const projects = [
      designer,
      poker,
      blackbox,
      loadMR(resolve('apps/site/public/data')),
      solo,
      arenaProject,
    ]
    const app = await serve(folder, 0, projects, 'docker')
    t.after(async () => {
      await app.close()
      rmSync(folder, { recursive: true, force: true })
    })
    for (const p of projects) {
      const api = app.origin + '/admin/sessions'
      const headers = { Authorization: 'Bearer ' + app.db.admin }
      const session = await (
        await fetch(api, {
          headers,
          method: 'POST',
          body: JSON.stringify({
            project: p.id,
            name: '验证 ' + p.title,
            option: p === blackbox ? '01' : '',
          }),
        })
      ).json()
      const base = session.taskUrl.slice(0, -5)
      const task = await (await fetch(session.taskUrl)).text()
      assert.ok(task.includes(base) && task.includes('/submit'))
      const get = (path: string) => fetch(base + path)
      let body = Buffer.from(await (await get('/example')).arrayBuffer())
      if (p === blackbox) {
        assert.equal((await upload(base + '/query', '{"id":"01","input":808}')).status, 200)
        const paper = await upload(base + '/paper', '{"id":"01"}')
        assert.equal(paper.status, 200)
        body = Buffer.from(
          JSON.stringify({
            '01': {
              answers: [1, 1, 1, 1],
              rule: '固定输出的接口测试',
              solution: 'function solve(x){return 1}',
            },
          }),
        )
      }
      if (p.id === 'mrbench') {
        const qs = await (await get('/questions')).json()
        assert.equal(qs.length, 4)
        const kit = unzipSync(new Uint8Array(await (await get('/kit')).arrayBuffer()))
        assert.equal(Object.keys(kit).filter((f) => f.endsWith('.png')).length, 4)
        body = Buffer.from(
          JSON.stringify(
            Object.fromEntries(
              qs.map((q: { id: string; type: string }) => [
                q.id,
                q.type === 'binary' ? 'YES' : 'A',
              ]),
            ),
          ),
        )
      }
      const checked = await upload(base + '/check', body)
      assert.ok(checked.ok, p.id + ' ' + (await checked.text()))
      const resp = await upload(base + '/test' + (p === poker ? '?games=1' : ''), body)
      assert.equal(resp.status, 202)
      const { testId } = await resp.json()
      await app.db.queue
      const result = await (await get('/results/' + testId)).json()
      assert.equal(
        result.status,
        'completed',
        JSON.stringify({ project: p.id, error: result.error }),
      )
      assert.ok(result.eligible, p.id + ' ' + result.summary)
      if (p === poker) assert.equal((await (await get('/status')).json()).quota.remaining, 999)
      if (p === solo) assert.equal(result.completed, 15)
      if (p === arenaProject) assert.equal(result.completed, 18)
      if (p === designer) assert.equal(result.completed, 3)
      const sub = await upload(base + '/submit', JSON.stringify({ testId }))
      assert.equal(sub.status, 201)
      const files = unzipSync(
        new Uint8Array(
          await (await fetch(api + '/' + session.id + '/archive', { headers })).arrayBuffer(),
        ),
      )
      assert.ok(body.equals(files[p.filename]))
      console.log(p.id, result.summary)
    }
  },
)
