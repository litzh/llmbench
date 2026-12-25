import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { sha } from '@llmbench/common'
import { repository, repositoryPaths } from '@llmbench/publishing/paths'
import { startConsole } from '../apps/console/startup.ts'

function fixture(t: TestContext) {
  const paths = repositoryPaths(mkdtempSync(join(tmpdir(), 'console-')))
  t.after(() => rmSync(paths.root, { force: true, recursive: true }))
  const adminUI = join(paths.root, 'console-ui')
  mkdirSync(join(adminUI, 'assets'), { recursive: true })
  writeFileSync(join(adminUI, 'index.html'), '<title>Console</title>')
  writeFileSync(join(adminUI, 'assets/main.js'), 'console.log(1)')
  cpSync(join(repository.content, 'questions/Q0001'), join(paths.content, 'questions/Q0001'), {
    recursive: true,
  })
  return { paths, adminUI, port: 0, detect: async () => ({ docker: false, chromium: false }) }
}

function admin(app: Awaited<ReturnType<typeof startConsole>>) {
  return (path: string, body?: unknown) =>
    fetch(app.origin + '/admin/' + path, {
      headers: { Authorization: 'Bearer ' + app.db.admin },
      method: body === undefined ? 'GET' : 'POST',
      body: JSON.stringify(body),
    })
}

test('不生成网站或配置模型即可登录、读取题库并保存题组，缺少隔离环境时拒绝专项执行', async (t) => {
  const options = fixture(t)
  const app = await startConsole(options)
  try {
    assert.equal(existsSync(join(options.paths.root, 'apps/site')), false)
    assert.ok(readFileSync(app.entry, 'utf8').includes(app.origin + '/#key=' + app.db.admin))
    if (process.platform !== 'win32') assert.equal(statSync(app.entry).mode & 0o777, 0o600)
    assert.equal(await (await fetch(app.origin)).text(), '<title>Console</title>')
    assert.equal(await (await fetch(app.origin + '/assets/main.js')).text(), 'console.log(1)')
    assert.equal((await fetch(app.origin + '/admin/projects')).status, 401)
    const call = admin(app)
    const { mode, capabilities, projects } = await (await call('projects')).json()
    assert.equal(mode, 'docker')
    assert.equal(capabilities.trusted, false)
    assert.deepEqual(
      projects.map((p: { id: string }) => p.id),
      ['html'],
    )
    for (const [project, reason] of [
      ['switchrun', 'Docker'],
      ['blackbox-author', 'Docker'],
      ['poker-rogue', 'Docker'],
      ['strudel-ear', 'Chromium'],
      ['mrbench', 'MRBench'],
    ]) {
      const result = await call('sessions', { project, name: '不可用' })
      assert.equal(result.status, 503)
      assert.ok(capabilities.reasons[project].includes(reason))
      assert.equal((await result.json()).error, capabilities.reasons[project])
    }
    const state = await (await call('workspace/core/state', {})).json()
    assert.equal(state.catalog.questions[0].id, 'Q0001')
    assert.deepEqual(state.models, [])
    assert.deepEqual(state.capabilities, capabilities)
    const saved = await call('workspace/core/set', { ids: ['Q0001'], title: '离线题组' })
    assert.ok(saved.ok)
  } finally {
    await app.close()
  }
  const reopened = await startConsole(options)
  try {
    assert.equal(reopened.db.admin, app.db.admin)
    const state = await (await admin(reopened)('workspace/core/state', {})).json()
    assert.equal(state.sets[0].title, '离线题组')
    assert.equal(existsSync(join(options.paths.root, 'apps/site')), false)
  } finally {
    await reopened.close()
  }
})

test('按注入目录启用 MRBench，资料不完整时保留历史会话及结果', async (t) => {
  const options = fixture(t)
  const data = join(options.paths.root, 'special')
  options.paths.publicData = data
  options.detect = async () => ({ docker: false, chromium: true })
  const image = join(data, 'mrbench/images/one.png')
  mkdirSync(join(data, 'mrbench/images'), { recursive: true })
  const bytes = Buffer.from('fixture')
  writeFileSync(image, bytes)
  const suites = [{ id: 'sample', title: '样题', ids: ['one'], hash: 'sample' }]
  const questions = [
    {
      id: 'one',
      type: 'choice',
      prompt: '选字母',
      image: 'images/one.png',
      imageHash: await sha(bytes),
    },
  ]
  writeFileSync(
    join(data, 'catalog.json'),
    JSON.stringify({ benchmarks: [{ id: 'mrbench', hash: 'v', suites }] }),
  )
  writeFileSync(join(data, 'mrbench/questions.json'), JSON.stringify(questions))
  writeFileSync(
    join(data, 'mrbench/scoring.json'),
    JSON.stringify({ one: { answer: 'A', labels: ['A', 'B'] } }),
  )
  const app = await startConsole(options)
  try {
    const call = admin(app)
    const { projects, capabilities } = await (await call('projects')).json()
    assert.ok(projects.some((p: { id: string }) => p.id === 'mrbench'))
    assert.match(capabilities.reasons['strudel-ear'], /音频/)
    const session = await call('sessions', { project: 'mrbench', name: '样题' })
    assert.equal(session.status, 201)
    const { taskUrl } = await session.json()
    const testUrl = new URL('test', taskUrl)
    const answer = await fetch(testUrl, { method: 'POST', body: JSON.stringify({ one: 'A' }) })
    assert.equal(answer.status, 202)
    await app.db.queue
  } finally {
    await app.close()
  }

  rmSync(image)
  const reopened = await startConsole(options)
  try {
    const call = admin(reopened)
    const [session] = await (await call('sessions')).json()
    assert.equal(session.project, 'mrbench')
    assert.equal(session.reports[0].status, 'completed')
    assert.equal((await fetch(session.taskUrl)).status, 503)
    assert.equal((await fetch(new URL('results', session.taskUrl))).status, 200)
    assert.equal((await fetch(new URL('test', session.taskUrl), { method: 'POST' })).status, 503)
    assert.equal((await call('sessions/' + session.id + '/close', {})).status, 200)
  } finally {
    await reopened.close()
  }
})
