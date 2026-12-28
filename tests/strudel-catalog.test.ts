import assert from 'node:assert/strict'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { build, read, root, write } from '@llmbench/publishing/build'
import { compileStrudelEar, compileStrudelRun } from '@llmbench/publishing/strudel-ear'
import { STRUDEL_PROTOCOL } from 'strudel-ear/dsl'
import { STRUDEL_CATALOG } from '@llmbench/strudel-ear/catalog'
import { strudelSuiteId } from '@llmbench/strudel-ear/results'
import { STRUDEL_DEMO_TRACK, STRUDEL_TEST_TRACKS } from '@llmbench/strudel-ear/tracks'
import { bankHash } from '@llmbench/engine/types'

const official = STRUDEL_TEST_TRACKS.map((t) => t.id)

test('公开曲目目录和评测曲目同序，旧入口复用相同的题组与曲目', async () => {
  const legacy = await import('@llmbench/engine/strudel/tracks')
  const results = await import('@llmbench/engine/strudel/results')
  assert.equal(legacy.STRUDEL_TEST_TRACKS, STRUDEL_TEST_TRACKS)
  assert.equal(results.strudelSuiteId, strudelSuiteId)
  assert.deepEqual(
    STRUDEL_CATALOG,
    legacy.STRUDEL_TRACKS.map(({ referenceCode, ...metadata }) => metadata),
  )
})

function sandbox(t: TestContext) {
  const repo = mkdtempSync(join(tmpdir(), 'llmbench-strudel-catalog-'))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  const folder = join(repo, 'content/benchmarks/strudel-ear')
  cpSync(join(root, 'content/benchmarks/strudel-ear'), folder, {
    recursive: true,
    filter: (path) => !path.endsWith('/runs'),
  })
  mkdirSync(join(repo, 'content/topics'), { recursive: true })
  writeFileSync(join(repo, 'content/topics/audio.yaml'), 'name: 音频\n')
  mkdirSync(join(repo, 'content/models'), { recursive: true })
  writeFileSync(join(repo, 'content/models/model.yaml'), 'name: Model\n')
  return { repo, folder, out: join(repo, 'apps/site/public/data/strudel-ear') }
}

// Deliberately inconsistent but schema-valid cached numbers must not determine rank.
function report(ids: string[]) {
  const score = { total: 12, pitch: 12, rhythm: 12, timbre: 12, balance: 12 }
  return {
    protocol: STRUDEL_PROTOCOL,
    summary: {
      ...score,
      protocol: STRUDEL_PROTOCOL,
      tracksScored: 1,
      totalTracks: 1,
      totalRenders: 99,
      avgChars: 500,
    },
    tracks: ids.map((id) => ({
      id,
      title: '旧标题',
      code: 's("bd")',
      effectiveChars: 500,
      lines: 14,
      rendersUsed: 2,
      score: { ...score, lagMs: 0, dbDiff: 0 },
    })),
  }
}

test('构建实测音频，按曲目集合分榜，规范化顺序并从 WAV 重算所有分数', async (t) => {
  const { repo, folder, out } = sandbox(t)
  const ids = {
    full: [...official].reverse(),
    first: ['track-01'],
    second: ['track-02'],
    pair: ['track-01', 'track-03'],
    reverse: ['track-03', 'track-01'],
    other: ['track-02', 'track-03'],
  }
  for (const [key, tracks] of Object.entries(ids)) {
    const run = join(folder, 'runs', key)
    mkdirSync(join(run, 'audio'), { recursive: true })
    writeFileSync(join(run, 'run.yaml'), 'model: model\ndate: 2026-12-23\n')
    write(join(run, 'results.json'), report(tracks))
    for (const id of tracks) {
      const wav = readFileSync(join(folder, 'audio', id + '.wav'))
      if (id !== 'track-01') wav.fill(0, 44)
      writeFileSync(join(run, 'audio', id + '.wav'), wav)
    }
  }
  await build(repo)
  const b = read(join(out, '../catalog.json')).benchmarks[0]
  assert.deepEqual(
    b.suites.map((s: { ids: string[] }) => s.ids),
    [official, ids.pair, ids.other, ids.first, ids.second],
  )
  const suites = Object.fromEntries(
    b.runs.map((r: { id: string; suite: string }) => [r.id, r.suite]),
  )
  assert.equal(suites.full, 'all')
  assert.equal(suites.first, 'track-01')
  assert.equal(suites.pair, suites.reverse)
  assert.notEqual(suites.pair, suites.other)
  assert.notEqual(suites.first, suites.second)
  const reverse = read(join(out, 'runs/reverse.json'))
  assert.deepEqual(
    reverse.tracks.map((tr: { id: string }) => tr.id),
    ids.pair,
  )
  assert.equal(reverse.tracks[0].title, STRUDEL_TEST_TRACKS[0].title)
  assert.equal(reverse.tracks[0].score.total, 100)
  assert.equal(reverse.tracks[1].score.total, 0)
  assert.deepEqual(reverse.summary, {
    protocol: STRUDEL_PROTOCOL,
    total: 50,
    pitch: 50,
    rhythm: 50,
    timbre: 50,
    balance: 50,
    tracksScored: 2,
    totalTracks: official.length,
    totalRenders: 4,
    avgChars: 7,
  })
  assert.deepEqual(
    reverse.summary,
    b.runs.find((r: { id: string }) => r.id === 'reverse').strudelEar,
  )
  assert.equal(read(join(out, 'runs/full.json')).summary.total, 20)
  assert.equal(
    readFileSync(join(out, reverse.tracks[0].audioFile)).length,
    readFileSync(join(folder, 'audio/track-01.wav')).length,
  )
})

test('正式曲只发布音频和元数据，音频内容及协议版本参与题库指纹', async (t) => {
  const { repo, folder, out } = sandbox(t)
  await build(repo)
  const b = read(join(out, '../catalog.json')).benchmarks[0]
  const bank = {
    questions: read(join(out, 'questions.json')),
    keys: read(join(out, 'scoring.json')),
  }
  assert.deepEqual(bank.keys, {})
  assert.equal(await bankHash(b.id, b.dataset, bank), b.hash)
  assert.equal(b.strudelEar.tracks[0].referenceCode, STRUDEL_DEMO_TRACK.referenceCode)
  const data = join(out, '..')
  for (const file of readdirSync(data, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.json')) continue
    const json = readFileSync(join(data, file), 'utf8')
    for (const track of STRUDEL_TEST_TRACKS)
      assert.ok(!json.includes(JSON.stringify(track.referenceCode)), file)
  }
  assert.equal(bank.questions[0].protocol, STRUDEL_PROTOCOL)
  bank.questions[0].protocol = 'other-protocol'
  assert.notEqual(await bankHash(b.id, b.dataset, bank), b.hash)
  const path = join(folder, 'audio/track-02.wav')
  const wav = readFileSync(path)
  wav[90] ^= 1
  writeFileSync(path, wav)
  assert.notEqual((await build(repo)).benchmarks[0].hash, b.hash)
})

test('收录拒绝空集合、重复、示范曲、非法 ID、超额及缺失或截短的音频', (t) => {
  const { folder, out } = sandbox(t)
  compileStrudelEar(folder, out)
  const run = join(folder, 'runs', 'bad')
  const compile = () => compileStrudelRun(run, out, 'bad')
  for (const ids of [[], ['track-01', 'track-01'], ['demo-00'], ['track-99'], ['../track-01']]) {
    assert.throws(() => strudelSuiteId(ids))
    write(join(run, 'results.json'), report(ids))
    assert.throws(compile, /曲目|Too small/)
  }
  const bad = report(['track-01'])
  bad.tracks[0].rendersUsed = 100
  write(join(run, 'results.json'), bad)
  assert.throws(compile, /超出渲染额度/)
  write(join(run, 'results.json'), report(['track-01']))
  assert.throws(compile, /缺少听音复现渲染音频/)
  mkdirSync(join(run, 'audio'))
  writeFileSync(
    join(run, 'audio/track-01.wav'),
    readFileSync(join(folder, 'audio/track-01.wav')).subarray(0, 10000),
  )
  assert.throws(compile, /时长/)
})
