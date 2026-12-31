import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { parse, stringify } from 'yaml'
import { grade } from 'rotation/grading'
import { encodeVox, mirror } from 'rotation/geometry'
import { evaluateStatic } from '@llmbench/questions'
import { previewPaper } from '@llmbench/catalog'
import { sha } from '@llmbench/common'
import { advance, fresh } from '@llmbench/blackbox/protocol'
import { puzzleScopes } from '@llmbench/blackbox/puzzles'
import { projectRequirements } from '@llmbench/engine/project'
import { createBlackboxProject } from '@llmbench/local/blackbox'
import { loadBlackbox } from '@llmbench/publishing/blackbox'
import { readQuestions } from '@llmbench/publishing/questions'
import { repository } from '@llmbench/publishing/paths'
import { readBenchmarkSpec } from '../packages/publishing/benchmark-spec.ts'
import { structureIds } from '../packages/publishing/structures.ts'
import { compileMRBench } from '../packages/publishing/mrbench.ts'

function temporary(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'content-bank-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const { catalog, questions } = await readQuestions(repository.content)
const sets = Object.fromEntries(catalog.sets.map((s) => [s.id, s.questions]))
const folders = (id: string) => join(repository.content, 'benchmarks', id)

test('MRBench 按结构去重，仅展示全局 Q 号，历史题和 BlackBox 保持原编号', () => {
  const all = [...sets['mrbench-all'], ...sets['blackbox-all']]
  assert.deepEqual(sets['mrbench-all'], structureIds(repository.content))
  assert.equal(sets['blackbox-all'].length, 42)
  assert.equal(new Set(all).size, all.length)
  assert.deepEqual(sets.starter, ['Q0001', 'Q0002', 'Q0109', 'Q0113', 'Q0005', 'Q0006'])
  assert.deepEqual(sets.spatial, ['Q0109', 'Q0113'])
  assert.equal(catalog.questions.length, all.length + 2)
  assert.deepEqual(sets.originals, [...sets.pilot, ...sets.advanced, ...sets.challenge])
  assert.deepEqual(
    [sets.classic.length, sets.pilot.length, sets.advanced.length, sets.challenge.length],
    [24, 6, 6, 6],
  )
  assert.deepEqual([...sets.classic, ...sets.originals].sort(), sets['blackbox-all'].slice().sort())
  assert.deepEqual(sets['pilot-full'], [...sets.pilot, ...sets['pilot-controls']])
  assert.deepEqual(sets.hard, [...sets.advanced, ...sets.challenge])
  assert.deepEqual(
    sets['mrbench-all'].slice(0, 9),
    Array.from({ length: 9 }, (_, i) => 'Q0' + (109 + i)),
  )
  const archive = JSON.parse(
    readFileSync(join(folders('mrbench-structures'), 'archive.json'), 'utf8'),
  ) as {
    id: string
    target: string | null
    source: string
    mirror?: boolean
    projections?: string[]
  }[]
  assert.equal(archive.length, 64)
  assert.equal(archive.filter((q) => !q.target).length, 11)
  assert.equal(archive.filter((q) => q.mirror).length, 4)
  assert.equal(new Set(archive.flatMap((q) => q.projections ?? [])).size, 144)
  for (const row of archive) {
    assert.ok(!row.target || sets['mrbench-all'].includes(row.target))
    assert.equal(
      questions.find((q) => q.id === row.id && q.source === row.source)?.status,
      'retired',
    )
    assert.ok(!catalog.questions.some((q) => q.id === row.id))
  }
})

test('Harness 与两套 MRBench 的题图、选项、题意和几何判分一致', async (t) => {
  const root = temporary(t)
  const ids: string[] = []
  let reconstructed = 0
  for (const name of ['mrbench', 'mrbench-hard']) {
    const folder = folders(name)
    const spec = readBenchmarkSpec(folder, name)
    const out = join(root, name)
    const bank = await compileMRBench(folder, spec, out, join(root, 'generated'))
    assert.equal(await sha(bank), spec.dataset!.hash)
    assert.equal(projectRequirements(name).container, undefined)
    assert.equal(projectRequirements(name).data, true)
    for (const item of bank.questions) {
      const source = [name, spec.dataset!.id, item.id].join('/')
      const q = questions.find((entry) => entry.source === source)
      assert.ok(q?.type === 'static', source)
      ids.push(q.id)
      assert.equal(q.assets.length, 1)
      assert.equal(q.assets[0].hash, item.imageHash)
      assert.equal(await sha(readFileSync(join(out, item.image!))), item.imageHash)
      assert.equal(q.assets[0].delivery, 'model')
      const key = bank.keys[item.id]
      assert.ok(grade(key, String(q.grading.expected)).correct)
      assert.equal(Object.hasOwn(item, 'answer'), false)
      if (name === 'mrbench-hard') {
        assert.equal(
          item.id,
          (await sha({ prompt: item.prompt, imageHash: item.imageHash })).slice(0, 20),
        )
        assert.equal(q.title, item.title)
        assert.equal('Lv.' + q.difficulty, item.difficulty)
      }
      if (!['Q0003', 'Q0004'].includes(q.id)) {
        const prompt = item.prompt
          .split('\n')
          .filter((s) => !s.startsWith('最后一行只写 ANSWER:'))
          .join('\n')
        assert.equal(q.prompt, prompt, q.id)
      }
      if (key.points) {
        reconstructed++
        assert.equal(q.grading.type, 'voxlang')
        for (const answer of [encodeVox(mirror(key.points)), 'START', '无效程序']) {
          assert.equal(evaluateStatic(q, { answer }).passed, grade(key, answer).correct)
        }
      } else {
        assert.equal(q.grading.type, 'exact')
        assert.ok(q.answer.type === 'choice')
        assert.deepEqual(q.answer.options, key.labels)
      }
    }
  }
  assert.equal(reconstructed, 9)
  const previous = parse(
    readFileSync(join(repository.root, 'archive/mrbench-question-sets/mrbench-all.yaml'), 'utf8'),
  )
  assert.deepEqual(ids, previous.questions)
})

test('BlackBox 42 个真实规则与 Harness 配对，已查询的试题在两种入口按同一顺序替换', async () => {
  const { puzzles } = await loadBlackbox()
  const scopes = puzzleScopes(puzzles)
  const batches = scopes.filter((s) => s.id.startsWith('batch:'))
  assert.deepEqual(
    batches.map((s) => s.puzzles.length),
    [24, 6, 6, 6],
  )
  assert.deepEqual(
    batches.flatMap((s) => s.puzzles.map((p) => p.id)),
    puzzles.slice(0, 42).map((p) => p.id),
  )
  for (const [index, id] of sets['blackbox-all'].entries()) {
    const q = questions.find((item) => item.id === id)
    assert.ok(q?.type === 'blackbox')
    const p = puzzles[index]
    assert.equal(q.source, 'blackbox/' + p.file.slice(0, -3))
    assert.equal(q.exploration.maxQueries, p.limit)
    const input = p.tests[0].input
    const session = advance(p, advance(p, fresh(), { name: 'query', input }), { name: 'get_tests' })
    const { state } = previewPaper(q, [input])
    assert.deepEqual(state.log, session.log, id)
    assert.deepEqual(state.paper, session.paper, id)
  }
})

test('更新题库后，原 BlackBox 会话保留 24 题和已领试卷，新会话可用全部 42 题', async (t) => {
  const bank = await loadBlackbox()
  const old = createBlackboxProject({ ...bank, puzzles: bank.puzzles.slice(0, 24) })
  const current = createBlackboxProject(bank)
  const context = {
    dir: temporary(t),
    mode: 'local' as const,
    option: 'all',
    base: 'http://127.0.0.1/',
    signal: new AbortController().signal,
  }
  await old.route!(context, 'POST', '/paper', new URLSearchParams(), Buffer.from('{"id":"02"}'))
  const original = old.status!(context) as { questions: { sealed: boolean }[] }
  assert.equal(original.questions.length, 24)
  assert.equal(original.questions[1].sealed, true)
  assert.deepEqual(current.status!(context), original)
  const next = current.status!({ ...context, dir: temporary(t) }) as typeof original
  assert.equal(next.questions.length, 42)
  assert.equal(next.questions[1].sealed, false)
})

test('原创题拒绝重复题号、错误答案、错配题图与无版本更新的修改', async (t) => {
  const dir = temporary(t)
  const folder = folders('mrbench-hard')
  const spec = readBenchmarkSpec(folder, 'mrbench-hard')
  const fixtures = join(dir, 'datasets', spec.dataset!.id)
  cpSync(join(folder, 'datasets', spec.dataset!.id), fixtures, { recursive: true })
  const config = join(fixtures, 'config.yaml')
  const first = parse(readFileSync(config, 'utf8')).items[0]
  async function check(items: unknown[], error: RegExp) {
    writeFileSync(config, stringify({ format: 'fixed', items }, { aliasDuplicateObjects: false }))
    await assert.rejects(compileMRBench(dir, spec, join(dir, 'out'), dir), error)
  }
  await check([first, first], /题号重复/)
  await check([{ ...first, answer: 'X' }], /参考答案不能通过评分/)
  await check([{ ...first, ability: 'discrimination' }], /题图布局不匹配/)
  await check([{ ...first, prompt: '不同的题面' }], /题库内容发生变化/)
})
