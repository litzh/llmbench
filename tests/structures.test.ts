import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { cpSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { sha } from '@llmbench/common'
import { optionsSchema } from '@llmbench/model'
import { repository, repositoryPaths } from '@llmbench/publishing/paths'
import {
  importStructure,
  readQuestions,
  lockQuestionVersions,
} from '@llmbench/publishing/questions'
import {
  compileStructures,
  readStructure,
  structureSuites,
  structureProject,
} from '../packages/publishing/structures.ts'
import { mrbench } from '@llmbench/local/mrbench'
import { createRun } from '@llmbench/engine/runner'
import { grade, verify } from '@llmbench/engine/score'
import { shape } from 'rotation/geometry'
import { readDrawings } from 'rotation/drawings'

function dir(t: TestContext) {
  const d = mkdtempSync(join(tmpdir(), 'bench-structure-'))
  t.after(() => rmSync(d, { force: true, recursive: true }))
  return d
}
const file = (id: string) => join('content', 'questions', id, 'structure.json')
test('工坊文件导入时发放全局题号，拒绝将同一几何保存为另一题，按原号升版', async (t) => {
  const root = dir(t)
  const a = importStructure(root, file('Q0109'))
  const b = importStructure(root, file('Q0113'))
  assert.deepEqual([a.id, b.id], ['Q0001', 'Q0002'])
  const { catalog } = await readQuestions(root)
  assert.deepEqual(catalog.sets, [
    { id: 'mrbench-all', title: 'MRBench 全部', questions: [a.id, b.id] },
  ])
  const next = JSON.parse(readFileSync(file('Q0109'), 'utf8'))
  const input = join(root, 'next.json')
  for (const p of Object.values(next.blocks) as number[][]) p[1] += 9
  for (const e of next.options.flat()) if (e.to) e.to[1] += 9
  writeFileSync(input, JSON.stringify(next))
  assert.throws(() => importStructure(root, input), /已收录.*Q0001/)
  assert.throws(() => importStructure(root, input, 'Q0001'), /递增/)
  await lockQuestionVersions(root)
  next.revision = 2
  next.tags = ['桥形']
  writeFileSync(input, JSON.stringify(next))
  assert.throws(() => importStructure(root, input, 'Q0002'), /已收录/)
  assert.equal(importStructure(root, input, a.id).id, a.id)
  const result = (await readQuestions(root)).catalog.questions
  assert.deepEqual(result[0].tags, ['MRBench', '桥形'])
  assert.equal(result[0].version, 2)
  assert.equal(result.length, 2)
  cpSync(file('Q0109'), join(root, 'questions/Q0003/structure.json'))
  await assert.rejects(readQuestions(root), /Q0003 与 Q0001 是相同结构/)
})
test('按结构分离试题、评分和解析，Harness 复用综合题图和答案，本地只发选中材料', async (t) => {
  const root = dir(t),
    out = join(root, 'out')
  for (const id of ['Q0109', 'Q0111', 'Q0114']) importStructure(root, file(id))
  const bank = await compileStructures(root, out)
  const { questions } = await readQuestions(root)
  const all = await structureSuites(bank)
  const ids = ['q0001', 'q0002', 'q0003']
  const suite = { id: 'combined-original', title: '综合三问', ids, hash: await sha(ids) }
  const dataset = { id: structureProject, hash: await sha(bank), suites: [suite, ...all] }
  assert.equal(all.length, 43)
  assert.equal(bank.questions.length, 3 * 11 * 4)
  for (const q of questions) {
    const item = bank.questions.find((x) => x.id === q.id.toLowerCase())!
    const key = bank.keys[item.id]
    assert.ok(q.type === 'static')
    assert.deepEqual(q.grading.expected, key.fields)
    assert.equal(q.assets[0].hash, item.imageHash)
    assert.equal(q.prompt, item.prompt)
    const { family } = readStructure(root, q.id)
    assert.deepEqual(
      family.choices.map((c) => c.description).sort(),
      ['旋转重合', '镜像', '移块', '删块'].sort(),
    )
    const shapes = family.choices.map((c) => shape(c.figure.points))
    assert.equal(new Set(shapes).size, 4)
    const wrong = family.choices.find((c) => c.description === '镜像')!
    assert.equal(
      grade(key, JSON.stringify({ ...key.fields, match: wrong.label })).difference,
      '镜像',
    )
  }
  for (const q of bank.questions) {
    assert.equal(grade(bank.keys[q.id], bank.keys[q.id].answer).correct, true)
    assert.ok(!('answer' in q) && !('edits' in q))
    if (q.image) assert.equal(await sha(readFileSync(join(out, q.image))), q.imageHash)
    if (q.modality === 'dsl') {
      assert.ok(!q.image)
      assert.ok(readDrawings(q.prompt).length >= 2)
    }
  }
  const project = mrbench(dataset, bank, (q) => readFileSync(join(out, q.image!)))
  const ctx = {
    dir: root,
    work: root,
    progress() {},
    base: 'http://127.0.0.1/',
    signal: new AbortController().signal,
    mode: 'local' as const,
    option: 'count-dsl~Q0001,Q0003',
  }
  assert.throws(() => project.optionTitle!('count-dsl~Q0002,Q0002'))
  assert.throws(() => project.optionTitle!('count-dsl~Q9999'))
  const kit = await project.route!(ctx, 'GET', '/kit', new URLSearchParams(), Buffer.alloc(0))
  const zip = unzipSync(kit!.body as Uint8Array)
  assert.deepEqual(Object.keys(zip).sort(), ['RULES.md', 'answers.json', 'questions.json'])
  const text = Buffer.from(zip['questions.json']).toString()
  assert.doesNotMatch(text, /match|blocks|edits|differences|bends|key|seed|Q0002/)
  assert.deepEqual(
    JSON.parse(text).map((q: { id: string }) => q.id),
    ['Q0001', 'Q0003'],
  )
  ctx.option = 'combined-original~Q0002'
  const payload = Buffer.from(JSON.stringify({ Q0002: bank.keys.q0002.fields }))
  const report = await project.test(ctx, payload, new URLSearchParams())
  assert.equal(report.rows?.[0].题号, 'Q0002')
  assert.equal(report.rows?.[0].分项, '3/3')
  assert.equal(report.rows?.[0].判定, '正确')
  assert.equal(grade(bank.keys['q0002-count-dsl'], 'not a number').valid, false)
})
test('新增其他题后仍可加载未改题目的实验，选中题目变化和跨题库复用均拒绝', async () => {
  const ids = ['q0109-count-dsl', 'q0110-count-dsl']
  const b = {
    id: structureProject,
    hash: await sha('v1'),
    suites: [{ id: 'count-dsl', title: '计数', ids, hash: await sha(ids) }],
    structures: [
      { id: 'q0109', hash: await sha('a') },
      { id: 'q0110', hash: await sha('b') },
    ],
  }
  const r = await createRun(
    b,
    'count-dsl',
    [ids[0]],
    optionsSchema.parse({ model: 'test' }),
    'https://gateway.example/v1',
  )
  const next = {
    ...b,
    hash: await sha('v2'),
    structures: [b.structures[0], { id: 'q0110', hash: await sha('c') }],
  }
  assert.deepEqual(await verify(r, next), r)
  await assert.rejects(
    verify({ ...r, structureHashes: { q0109: await sha('different') } }, b),
    /版本不一致/,
  )
  await assert.rejects(verify({ ...r, structureHashes: {} }, next), /版本不一致/)
  await assert.rejects(verify(r, { ...next, structures: b.structures.slice(1) }), /版本不一致/)
  await assert.rejects(verify(r, { ...next, id: 'another' }), /版本不一致/)
  await assert.rejects(verify({ ...r, structureHashes: undefined }, next), /版本不一致/)
})

test('公开结构实验保留所选范围，扩充题库后可复算，未完成或登记不符时拒绝', async (t) => {
  const { build } = await import('@llmbench/publishing/build')
  const paths = repositoryPaths(dir(t))
  const content = paths.content
  const folder = join(content, 'benchmarks', structureProject)
  for (const part of ['topics/spatial.yaml', 'benchmarks/mrbench-structures/benchmark.yaml']) {
    cpSync(join(repository.content, part), join(content, part))
  }
  mkdirSync(join(content, 'models'), { recursive: true })
  writeFileSync(join(content, 'models/test.yaml'), 'name: Test\n')
  importStructure(content, file('Q0109'))
  importStructure(content, file('Q0113'))
  const [bank] = (await build(paths.root)).benchmarks
  const id = 'q0001-count-dsl'
  const r = await createRun(
    bank,
    'count-dsl',
    [id],
    optionsSchema.parse({ model: 'test' }),
    'https://gateway.example/v1',
  )
  const output = join(folder, 'runs', 'selection')
  mkdirSync(output, { recursive: true })
  const register = (hash: string) =>
    writeFileSync(
      join(output, 'run.yaml'),
      'model: Test\ndate: 2026-12-15\ndataset_hash: ' + hash + '\n',
    )
  const save = () => writeFileSync(join(output, 'experiment.json'), JSON.stringify(r))
  register(bank.hash)
  save()
  await assert.rejects(build(paths.root), /尚未完成/)
  r.state = 'completed'
  r.predictions.push({
    id,
    started: 1,
    attempts: [],
    checkpoints: [],
    requiresContext: false,
    status: 'ok',
    response: '7',
    latency_seconds: 1,
  })
  save()
  importStructure(content, file('Q0114'))
  const [next] = (await build(paths.root)).benchmarks
  assert.notEqual(next.hash, bank.hash)
  assert.equal(next.count, 3)
  const [report] = next.runs
  assert.ok('total' in report && 'correct' in report && 'ids' in report)
  assert.equal(report.total, 1)
  assert.equal(report.correct, 1)
  assert.deepEqual(report.ids, [id])
  register(next.hash)
  await assert.rejects(build(paths.root), /登记的题库摘要不符/)
})
