import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { unzipSync } from 'fflate'
import { parse } from 'yaml'
import { generateProjections } from 'rotation/diagnostic'
import { readDrawings } from 'rotation/drawings'
import { ensure, sha } from '@llmbench/common'
import { grade } from '@llmbench/engine/score'
import type { Job } from '@llmbench/engine/project'
import { mrbench } from '@llmbench/local/mrbench'

test('投影对照保持相同题序和答案，纯文本题不打包 PNG，Agent 仅获得所选公开题面', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rotation-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const base = 'content/benchmarks/mrbench-projection'
  const { dataset, id } = parse(readFileSync(join(base, 'benchmark.yaml'), 'utf8'))
  const cfg = parse(readFileSync(join(base, 'datasets', dataset.id, 'config.yaml'), 'utf8'))
  const images = new Map<string, Uint8Array>()
  const bank = await generateProjections(cfg.seed, cfg.groups, (name, data) =>
    images.set(name, data),
  )
  assert.equal(await sha(bank), dataset.hash)
  assert.equal(images.size, 96)
  assert.equal(new Set(bank.questions.map((q) => q.pairId)).size, 48)
  const [png, dsl, both] = ['png', 'dsl', 'both'].map((mode) =>
    bank.questions.filter((q) => q.modality === mode),
  )
  assert.deepEqual([png.length, dsl.length, both.length], [48, 48, 48])
  for (const [i, q] of dsl.entries()) {
    assert.ok(q.pairId)
    assert.equal(q.pairId, png[i].pairId)
    assert.equal(q.pairId, both[i].pairId)
    assert.ok(!q.image && !q.imageHash)
    assert.ok(readDrawings(q.prompt).length >= 2)
    assert.equal(both[i].prompt, q.prompt)
    assert.ok(q.prompt.startsWith(png[i].prompt))
    assert.equal(both[i].imageHash, png[i].imageHash)
    assert.equal(await sha(images.get(png[i].image!)), png[i].imageHash)
    const key = bank.keys[q.id]
    assert.deepEqual(key, bank.keys[both[i].id])
    assert.deepEqual(key, bank.keys[png[i].id])
    assert.ok(grade(key, key.answer).correct)
  }
  const suites = [dsl, both].map((qs) => ({
    id: qs[0].modality!,
    title: '选题',
    ids: [qs[0].id],
    hash: '',
  }))
  const project = mrbench({ id, hash: dataset.hash, suites }, bank, (q) => {
    const image = images.get(q.image!)
    ensure(image, '题图读取错误')
    return image
  })
  assert.equal(project.id, id)
  const job: Job = {
    dir,
    work: dir,
    base: 'http://127.0.0.1',
    option: 'dsl',
    signal: new AbortController().signal,
    mode: 'local',
    progress: () => {},
  }
  const query = new URLSearchParams()
  const get = async (path: string) => project.route!(job, 'GET', path, query, Buffer.alloc(0))
  assert.equal(await get('/undefined'), undefined)
  assert.equal(await get('/' + png[0].image), undefined)
  const unpack = async () => unzipSync((await get('/kit'))!.body as Uint8Array)
  const files = await unpack()
  assert.deepEqual(Object.keys(files).sort(), ['RULES.md', 'answers.json', 'questions.json'])
  assert.deepEqual(JSON.parse(new TextDecoder().decode(files['questions.json'])), [
    { id: dsl[0].id, prompt: dsl[0].prompt, type: dsl[0].type },
  ])
  job.option = 'both'
  assert.deepEqual((await unpack())[both[0].image!], images.get(both[0].image!))
  const submission = Buffer.from(JSON.stringify({ [both[0].id]: bank.keys[both[0].id].answer }))
  assert.match((await project.test(job, submission, query)).summary, /答对 1 \/ 1/)
  await assert.rejects(project.test(job, submission, query), /已交卷/)
})
