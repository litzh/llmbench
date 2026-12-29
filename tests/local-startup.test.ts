import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { sha } from '@llmbench/common'
import { repository, repositoryPaths } from '@llmbench/publishing/paths'
import { readBenchmarkSpec } from '@llmbench/publishing/benchmark-spec'
import { detectEnvironment, startConsole } from '../apps/console/startup.ts'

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

async function rotationFixture(t: TestContext) {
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
  return { options, image, data, suites, questions }
}

test('按注入目录启用 MRBench，资料不完整时保留历史会话及结果', async (t) => {
  const { options, image } = await rotationFixture(t)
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

test('MRBench 重启后仅在原题库、题面及答案完全一致时接受旧卷', async (t) => {
  const { options, data, questions, suites } = await rotationFixture(t)
  const app = await startConsole(options)
  const { taskUrl, id } = await (async () => {
    try {
      const response = await admin(app)('sessions', { project: 'mrbench', name: '旧卷' })
      const session = await response.json()
      assert.equal((await fetch(new URL('kit', session.taskUrl))).status, 200)
      return session
    } finally {
      await app.close()
    }
  })()
  const answer = { method: 'POST', body: JSON.stringify({ one: 'A' }) }
  for (const [file, value] of [
    ['mrbench/scoring.json', { one: { answer: 'B', labels: ['A', 'B'] } }],
    ['mrbench/questions.json', [{ ...questions[0], prompt: '新题面' }]],
    ['catalog.json', { benchmarks: [{ id: 'mrbench', hash: 'new', suites }] }],
    [
      'catalog.json',
      { benchmarks: [{ id: 'mrbench', hash: 'v', suites: [{ ...suites[0], hash: 'other' }] }] },
    ],
  ] as const) {
    const path = join(data, file)
    const original = readFileSync(path)
    writeFileSync(path, JSON.stringify(value))
    const reopened = await startConsole(options)
    try {
      const [session] = await (await admin(reopened)('sessions')).json()
      assert.equal(session.id, id)
      for (const route of ['questions', 'kit', 'check', 'test']) {
        const result = await fetch(
          new URL(route, session.taskUrl),
          ['test', 'check'].includes(route) ? answer : {},
        )
        assert.equal(result.status, 409, route)
        assert.match((await result.json()).error, /题库版本/)
      }
      assert.deepEqual(await (await fetch(new URL('results', session.taskUrl))).json(), [])
    } finally {
      await reopened.close()
      writeFileSync(path, original)
    }
  }
  const restored = await startConsole(options)
  try {
    const [session] = await (await admin(restored)('sessions')).json()
    assert.equal(new URL(session.taskUrl).pathname, new URL(taskUrl).pathname)
    assert.equal((await fetch(new URL('test', session.taskUrl), answer)).status, 202)
    await restored.db.queue
    const [report] = await (await fetch(new URL('results', session.taskUrl))).json()
    assert.match(report.summary, /答对 1 \/ 1/)
  } finally {
    await restored.close()
  }
  const file = join(restored.db.root, id, 'session.json')
  const meta = JSON.parse(readFileSync(file, 'utf8'))
  delete meta.projectRevision
  writeFileSync(file, JSON.stringify(meta))
  const legacy = await startConsole(options)
  try {
    const [session] = await (await admin(legacy)('sessions')).json()
    assert.equal((await fetch(new URL('questions', session.taskUrl))).status, 409)
    assert.equal((await fetch(new URL('test', session.taskUrl), answer)).status, 409)
    const reports = await (await fetch(new URL('results', session.taskUrl))).json()
    assert.equal(reports.length, 1)
    assert.match(reports[0].summary, /答对 1 \/ 1/)
  } finally {
    await legacy.close()
  }
})

test('编辑中的评测配置按目录隔离，旧会话保留创建时的名称，修正配置立即恢复', async (t) => {
  const options = fixture(t)
  const root = join(options.paths.content, 'benchmarks')
  const valid = join(root, 'cast-infinity')
  cpSync(join(repository.content, 'benchmarks/cast-infinity'), valid, { recursive: true })
  const app = await startConsole(options)
  t.after(() => app.close())
  const call = admin(app)
  const create = () =>
    call('sessions', { project: 'html', option: 'cast-infinity', name: '旧作品' })
  const session = await (await create()).json()
  assert.match(session.range, /Cast Infinity/)
  const draft = join(root, 'new-work')
  mkdirSync(draft)
  for (const bad of ['title: [', 'id: new-work\ntitle: 18\n']) {
    writeFileSync(join(draft, 'benchmark.yaml'), bad)
    const [projects, benchmarks, sessions] = await Promise.all(
      ['projects', 'benchmarks', 'sessions'].map((id) => call(id)),
    )
    assert.deepEqual([projects.status, benchmarks.status, sessions.status], [200, 200, 200])
    const result = await projects.json()
    assert.match(result.issues[0], /new-work\/benchmark.yaml/)
    assert.equal(result.projects[0].options[0].id, 'cast-infinity')
    assert.deepEqual(await benchmarks.json(), result.benchmarks)
    assert.equal((await sessions.json())[0].range, session.range)
    assert.throws(() => readBenchmarkSpec(draft, 'new-work'))
  }
  assert.equal((await create()).status, 201)
  const source = readFileSync(join(valid, 'benchmark.yaml'), 'utf8')
  writeFileSync(join(draft, 'benchmark.yaml'), source.replace('id: cast-infinity', 'id: new-work'))
  const restored = await (await call('projects')).json()
  assert.deepEqual(restored.issues, [])
  assert.equal(restored.projects[0].options.length, 2)
  writeFileSync(join(valid, 'benchmark.yaml'), 'title: [')
  assert.equal((await (await call('sessions')).json())[0].range, session.range)
  assert.equal((await create()).status, 400)
})

test('不同控制台实例的 BlackBox 答题和出题目录完全独立，空目录不回退到内置题库', async (t) => {
  async function open(count: number) {
    const options = fixture(t)
    const root = join(options.paths.content, 'benchmarks/blackbox/puzzles')
    if (count >= 0) mkdirSync(root, { recursive: true })
    if (count > 0) {
      symlinkSync(
        join(repository.root, 'packages'),
        join(options.paths.root, 'packages'),
        'junction',
      )
      for (const file of ['001-holes.ts', '002-histogram.ts'].slice(0, count))
        cpSync(join(repository.content, 'benchmarks/blackbox/puzzles', file), join(root, file))
    }
    const app = await startConsole({ ...options, mode: 'local' })
    t.after(() => app.close())
    return admin(app)
  }
  const [one, two, empty, absent] = await Promise.all([open(1), open(2), open(0), open(-1)])
  for (const [call, count] of [
    [one, 1],
    [two, 2],
    [empty, 0],
    [absent, 0],
    [one, 1],
  ] as const) {
    const { projects, capabilities } = await (await call('projects')).json()
    const box = projects.find((p: { id: string }) => p.id === 'blackbox')
    const create = (project: string) => call('sessions', { project, name: '隔离目录' })
    const author = await (await create('blackbox-author')).json()
    assert.equal((await (await fetch(new URL('catalog', author.taskUrl))).json()).length, count)
    const session = await create('blackbox')
    if (!count) {
      assert.equal(box, undefined)
      assert.ok(capabilities.disabled.includes('blackbox'))
      assert.equal(session.status, 503)
    } else {
      assert.equal(box.options[0].title, '全部例题 · ' + count + ' 题')
      assert.equal(session.status, 201)
      const { taskUrl } = await session.json()
      const status = await (await fetch(new URL('status', taskUrl))).json()
      assert.equal(status.questions.length, count)
    }
  }
})

test('Docker 使用实际镜像逐项判断，HTML 和 Strudel 仅按浏览器及素材检查', async (t) => {
  for (const docker of [false, true]) {
    const options = fixture(t)
    const audio = 'benchmarks/strudel-ear/audio'
    cpSync(join(repository.content, audio), join(options.paths.content, audio), { recursive: true })
    const seen: string[] = []
    const env = await detectEnvironment(
      'docker',
      async (image) => {
        seen.push(image)
        return image === 'node:24-slim' ? docker : !docker
      },
      'custom-poker:test',
    )
    assert.deepEqual(seen, ['node:24-slim', 'custom-poker:test'])
    const app = await startConsole({ ...options, detect: async () => ({ ...env, chromium: true }) })
    t.after(() => app.close())
    const call = admin(app)
    const { projects, capabilities } = await (await call('projects')).json()
    const ids = projects.map((p: { id: string }) => p.id)
    assert.ok(ids.includes('html') && ids.includes('strudel-ear'))
    assert.equal(ids.includes('poker-rogue'), !docker)
    assert.equal(ids.includes('switchrun'), docker)
    if (docker) {
      assert.match(capabilities.reasons['poker-rogue'], /镜像/)
      assert.equal((await call('sessions', { project: 'poker-rogue', name: '缺镜像' })).status, 503)
    }
  }
})
