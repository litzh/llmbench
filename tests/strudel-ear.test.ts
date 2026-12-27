import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { root as repoRoot } from '@llmbench/publishing/build'
import { repositoryPaths } from '@llmbench/publishing/paths'
import {
  STRUDEL_PROTOCOL,
  STRUDEL_SAMPLE_RATE,
  STRUDEL_SOUNDS,
  stripStrudelComments,
  validateStrudelCode,
} from 'strudel-ear/dsl'
import { checkStrudelSyntax } from 'strudel-ear/pattern'
import { STRUDEL_TEST_TRACKS, STRUDEL_TRACKS } from '../packages/engine/strudel/tracks.ts'
import { audioStats, encodeWavFromChannels, parseWav, scoreAudio } from 'strudel-ear/score'
import {
  closeStrudelRenderer,
  createStrudelProject,
  evaluateStrudel,
} from '@llmbench/local/strudel'
import { unzipSync } from 'fflate'
import { frozenPayload } from '@llmbench/local/evaluation'
import { createStrudelRenderer, findChromeExecutable } from 'strudel-ear/renderer'
import { serve } from '../apps/console/server.ts'

const refAudioDir = join(repoRoot, 'content/benchmarks/strudel-ear/audio')

test('全部 6 首 Strudel 曲目代码满足长度/安全限制、语法有效且预渲染 WAV 合法', () => {
  assert.equal(STRUDEL_TRACKS.length, 6)
  assert.equal(STRUDEL_TEST_TRACKS.length, 5)
  for (const t of STRUDEL_TRACKS) {
    const metrics = validateStrudelCode(t.referenceCode, {
      maxChars: t.maxChars,
      maxLines: t.maxLines,
    })
    assert.ok(metrics.effectiveChars > 20)
    const syntax = checkStrudelSyntax(t.referenceCode, t.durationSec, t.cps)
    assert.ok(syntax.events >= 20, `${t.id} 事件数过少`)

    const wavPath = join(refAudioDir, `${t.id}.wav`)
    assert.equal(existsSync(wavPath), true, `缺少参考音频 ${wavPath}`)
    const parsed = parseWav(readFileSync(wavPath))
    assert.equal(parsed.sampleRate, STRUDEL_SAMPLE_RATE)
    const st = audioStats(parsed)
    assert.equal(st.silent, false)
  }
})

test('validateStrudelCode 拒绝超长、循环、外链采样和底层 Web Audio 访问', () => {
  assert.throws(
    () => validateStrudelCode('while(true) {}', { maxChars: 200, maxLines: 10 }),
    /禁止手写循环/,
  )
  assert.throws(
    () =>
      validateStrudelCode('samples("https://evil.test/map.json"); s("bd")', {
        maxChars: 200,
        maxLines: 10,
      }),
    /禁止加载外部采样包/,
  )
  assert.throws(
    () =>
      validateStrudelCode('new OfflineAudioContext(2, 100, 22050)', {
        maxChars: 200,
        maxLines: 10,
      }),
    /禁止直接调用底层 Web Audio/,
  )
  assert.throws(
    () => validateStrudelCode('s("bd")'.repeat(50), { maxChars: 100, maxLines: 10 }),
    /超出本题上限/,
  )
})

test('4 维声学评分区分度：自比 100 分，静音 0 分，白噪声与不相关曲目低分', () => {
  const wav1 = readFileSync(join(refAudioDir, 'track-01.wav'))
  const wav2 = readFileSync(join(refAudioDir, 'track-03.wav'))
  const parsed1 = parseWav(wav1)

  const selfScore = scoreAudio(wav1, wav1)
  assert.equal(selfScore.total, 100)
  assert.equal(selfScore.pitch, 100)
  assert.equal(selfScore.rhythm, 100)
  assert.equal(selfScore.timbre, 100)
  assert.equal(selfScore.balance, 100)

  // Silence -> 0
  const zeros = new Float64Array(parsed1.frames)
  const silentWav = encodeWavFromChannels(zeros, zeros, parsed1.sampleRate)
  assert.equal(scoreAudio(wav1, silentWav).total, 0)

  // Deterministic white noise -> must stay very low (centered chroma eliminates uniform baseline!)
  const noiseL = new Float64Array(parsed1.frames)
  const noiseR = new Float64Array(parsed1.frames)
  let s = 1234567
  for (let i = 0; i < parsed1.frames; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    noiseL[i] = (s / 2147483648 - 1) * 0.25
    noiseR[i] = noiseL[i]
  }
  const noiseWav = encodeWavFromChannels(noiseL, noiseR, parsed1.sampleRate)
  const noiseScore = scoreAudio(wav1, noiseWav)
  assert.ok(noiseScore.pitch < 15, `白噪声音高分过高: ${noiseScore.pitch}`)
  assert.ok(noiseScore.total < 20, `白噪声总分过高: ${noiseScore.total}`)

  // Unrelated track -> low score
  const diffScore = scoreAudio(wav1, wav2)
  assert.ok(diffScore.total < 35, `不相关曲目分数过高: ${diffScore.total}`)
})

const chromeAvailable = Boolean(findChromeExecutable())

test('仅解析音乐表达式和受支持的模式变换', () => {
  const limits = { maxChars: 200, maxLines: 10 }
  for (const code of [
    'unknownMusic("bd")',
    's("bd").foo()',
    's("bd").gain = 1',
    's("bd"); s("hh")',
  ]) {
    assert.throws(() => validateStrudelCode(code, limits), code)
  }
  for (const sound of STRUDEL_SOUNDS)
    assert.ok(checkStrudelSyntax(sound.previewCode, 1.5, 0.5).events > 0)
  assert.throws(() => checkStrudelSyntax('s("unknown")', 8, 1), /内置音色/)
  assert.equal(stripStrudelComments('s("bd//2")/* note */.gain(0.5)// end'), 's("bd//2").gain(0.5)')
  const code = 'setcpm(120/4); s("bd").every(2, x => x.fast(2))'
  validateStrudelCode(code, limits)
  assert.equal(checkStrudelSyntax(code, 8, 1).effectiveCps, 0.5)
})

test(
  '拆分后示范曲和五首正式曲均为满分，重复渲染混响曲保持评分',
  { skip: !chromeAvailable },
  async () => {
    const renderer = await createStrudelRenderer()
    try {
      for (const t of STRUDEL_TRACKS) {
        const target = readFileSync(join(refAudioDir, t.id + '.wav'))
        const count = ['track-02', 'track-05'].includes(t.id) ? 2 : 1
        for (let i = 0; i < count; i++) {
          const { wav } = await renderer.render({
            code: t.referenceCode,
            durationSec: t.durationSec,
            cps: t.cps,
          })
          assert.equal(wav.length, target.length)
          assert.equal(scoreAudio(target, wav).total, 100, t.id)
          // Chromium builds can differ slightly in the final PCM quantization.
          let maxDiff = 0
          for (let offset = 44; offset < wav.length; offset += 2)
            maxDiff = Math.max(
              maxDiff,
              Math.abs(wav.readInt16LE(offset) - target.readInt16LE(offset)),
            )
          assert.ok(maxDiff <= 4, t.id + ' PCM difference ' + maxDiff)
        }
      }
    } finally {
      await renderer.close()
    }
  },
)

test('听音复现只读取指定项目的参考音频和干声缓存', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'llmbench-audio-paths-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const paths = repositoryPaths(dir)
  const project = createStrudelProject(paths)
  const ctx = {
    dir,
    option: 'track-01',
    base: '',
    mode: 'local' as const,
    signal: new AbortController().signal,
  }
  const get = (path: string) =>
    project.route!(ctx, 'GET', path, new URLSearchParams(), Buffer.alloc(0))
  await assert.rejects(get('/tracks/track-01/audio'), /目标参考音频缺失/)
  const cache = join(paths.generated, 'strudel-sounds', STRUDEL_PROTOCOL)
  mkdirSync(cache, { recursive: true })
  const bytes = encodeWavFromChannels(
    new Float64Array(32),
    new Float64Array(32),
    STRUDEL_SAMPLE_RATE,
  )
  writeFileSync(join(cache, 'bd.wav'), bytes)
  assert.deepEqual((await get('/sounds/bd.wav'))?.body, Buffer.from(bytes))
})

test(
  '并发试听不能透支最后一次额度，旧会话归档保持只有最终版',
  { skip: !chromeAvailable },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'llmbench-ear-legacy-'))
    t.after(async () => {
      await closeStrudelRenderer()
      rmSync(dir, { recursive: true, force: true })
    })
    const track = STRUDEL_TEST_TRACKS[0]
    const ctx = {
      dir,
      base: '',
      option: track.id,
      mode: 'local' as const,
      signal: new AbortController().signal,
      work: join(dir, 'formal'),
      progress() {},
    }
    const state = join(dir, 'strudel-state.json')
    writeFileSync(state, JSON.stringify({ renders: { [track.id]: track.renderLimit - 1 } }))
    const project = createStrudelProject()
    const render = (code: string) =>
      project.route!(
        ctx,
        'POST',
        '/render',
        new URLSearchParams(),
        Buffer.from(JSON.stringify({ track: track.id, code })),
      )
    const trials = await Promise.allSettled([render('s("bd")'), render('s("sd")')])
    assert.equal(trials.filter((r) => r.status === 'fulfilled').length, 1)
    assert.match(String(trials.find((r) => r.status === 'rejected')?.reason), /用完/)
    assert.equal(JSON.parse(readFileSync(state, 'utf8')).renders[track.id], track.renderLimit)
    const { resultsPath, replaysDir } = await evaluateStrudel(
      ctx,
      Buffer.from(JSON.stringify({ [track.id]: track.referenceCode })),
    )
    const [row] = JSON.parse(readFileSync(resultsPath, 'utf8')).tracks
    assert.equal(row.versions, undefined)
    assert.equal(row.rendersUsed, track.renderLimit)
    assert.equal(existsSync(join(replaysDir, track.id + '-' + track.renderLimit + '.wav')), false)
  },
)

test('听音复现会话按选曲检查，冻结后才能评分和收录', async () => {
  const work = mkdtempSync(join(tmpdir(), 'llmbench-strudel-'))
  const repo = join(work, 'repo')
  const folder = 'content/benchmarks/strudel-ear'
  cpSync(join(repoRoot, folder), join(repo, folder), {
    recursive: true,
    filter: (path) => !path.endsWith('/runs'),
  })
  mkdirSync(join(repo, 'content/topics'), { recursive: true })
  writeFileSync(join(repo, 'content/topics/audio.yaml'), 'name: 音频\n')
  mkdirSync(join(repo, 'content/models'), { recursive: true })
  writeFileSync(join(repo, 'content/models/test-model.yaml'), 'name: Test Model\n')
  const strudelEarProject = createStrudelProject(repositoryPaths(repo))
  const app = await serve(join(work, 'sessions'), 0, [strudelEarProject], 'local', repo)
  const adminHeaders = {
    Authorization: 'Bearer ' + app.db.admin,
    'Content-Type': 'application/json',
  }
  try {
    const combo = app.db.create('组合', 'strudel-ear', 'track-01-track-03')
    assert.deepEqual(
      (strudelEarProject.status!(app.db.context(combo)) as { tracks: { id: string }[] }).tracks.map(
        (t) => t.id,
      ),
      ['track-01', 'track-03'],
    )
    assert.throws(() => app.db.create('错误', 'strudel-ear', 'track-01-track-99'), /范围/)
    const createRes = await fetch(app.origin + '/admin/sessions', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Strudel 评测会话',
        project: 'strudel-ear',
        option: 'track-01',
        model: 'test-model',
      }),
    })
    assert.equal(createRes.status, 201)
    const session = (await createRes.json()) as { taskUrl: string }
    const base = session.taskUrl.replace(/\/task$/, '')

    const soundsMd = await (await fetch(base + '/sounds')).text()
    assert.match(soundsMd, /epiano/)
    assert.match(soundsMd, /bd/)

    const tracks = (await (await fetch(base + '/tracks')).json()) as {
      demo: { id: string; referenceCode?: string }
      tracks: { id: string; referenceCode?: string; renderLimit: number; remaining: number }[]
    }
    assert.equal(tracks.demo.id, 'demo-00')
    assert.ok(tracks.demo.referenceCode)
    assert.equal(tracks.tracks.length, 1)
    assert.equal(tracks.tracks[0].id, 'track-01')
    assert.equal(tracks.tracks[0].referenceCode, undefined)
    assert.equal(tracks.tracks[0].remaining, tracks.tracks[0].renderLimit)

    const wavRes = await fetch(base + '/tracks/track-01/audio')
    assert.equal(wavRes.status, 200)
    const wavBuf = new Uint8Array(await wavRes.arrayBuffer())
    assert.equal(parseWav(wavBuf).sampleRate, STRUDEL_SAMPLE_RATE)

    // Free /check does not consume render credits
    const checkOk = await fetch(base + '/check', {
      method: 'POST',
      body: JSON.stringify({ track: 'track-01', code: 's("bd sd hh*4")' }),
    })
    assert.equal(checkOk.status, 200)

    const checkBad = await fetch(base + '/check', {
      method: 'POST',
      body: JSON.stringify({ track: 'track-01', code: 'while(true){}' }),
    })
    assert.equal(checkBad.status, 422)

    // Verify render credits untouched after /check
    const afterStatus = (await (await fetch(base + '/status')).json()) as {
      tracks: { rendersUsed: number }[]
    }
    assert.equal(afterStatus.tracks[0].rendersUsed, 0)

    if (chromeAvailable) {
      const renderRes = await fetch(base + '/render?format=json', {
        method: 'POST',
        body: JSON.stringify({
          track: 'track-01',
          code: STRUDEL_TEST_TRACKS[0].referenceCode,
        }),
      })
      assert.equal(renderRes.status, 200)
      const renderData = (await renderRes.json()) as {
        used: number
        remaining: number
        wavBase64: string
      }
      assert.equal(renderData.used, 1)
      assert.equal(renderData.remaining, STRUDEL_TEST_TRACKS[0].renderLimit - 1)
      assert.ok(renderData.wavBase64.length > 1000)
    }

    const s = app.db.sessions[0]
    const body = JSON.stringify({ 'track-01': STRUDEL_TEST_TRACKS[0].referenceCode })
    const testRes = await fetch(base + '/test', { method: 'POST', body })
    assert.equal(testRes.status, 202)
    const { testId } = (await testRes.json()) as { testId: string }
    await app.db.queue
    const report = await (await fetch(base + '/results/' + testId)).json()
    assert.equal(report.status, 'completed', report.error)
    assert.equal(report.eligible, true)
    assert.equal(report.details, undefined)
    assert.equal(report.artifacts, undefined)
    assert.equal(report.points, undefined)
    const status = await (await fetch(base + '/status')).json()
    assert.equal(status.tracks[0].rendersUsed, chromeAvailable ? 1 : 0)
    await assert.rejects(app.db.evaluate(s), /先冻结/)
    const submit = await fetch(base + '/submit', {
      method: 'POST',
      body: JSON.stringify({ testId }),
    })
    assert.equal(submit.status, 201)
    assert.equal(frozenPayload(app.db, s).bytes.toString(), body)
    const zip = unzipSync(app.db.archive(s))
    assert.equal(Buffer.from(zip['patterns.json']).toString(), body)
    assert.equal(zip['formal/scores.json'], undefined)
    assert.equal((await fetch(base + '/test', { method: 'POST', body })).status, 409)
    await assert.rejects(app.db.publishSession(s), /请先完成正式复测/)
    if (chromeAvailable) {
      await app.db.evaluate(s)
      await app.db.queue
      const ev = s.meta.evaluation!
      assert.equal(ev.status, 'completed', ev.error)
      const archive = unzipSync(app.db.archive(s))
      assert.equal(
        JSON.parse(Buffer.from(archive['formal/scores.json']).toString()).summary.total,
        100,
      )
      assert.ok(archive['formal/audio/track-01.wav'].length > 1000)
      assert.ok(archive['formal/audio/track-01-1.wav'].length > 1000)
      const published = await app.db.publishSession(s)
      assert.match(published.record.id, /track-01/)
      const catalog = JSON.parse(
        readFileSync(join(repo, 'apps/site/public/data/catalog.json'), 'utf8'),
      )
      assert.equal(catalog.benchmarks[0].runs[0].suite, 'track-01')
      const baseDir = join(repo, 'apps/site/public/data/strudel-ear/runs')
      const detail = JSON.parse(readFileSync(join(baseDir, published.record.id + '.json'), 'utf8'))
      assert.equal(detail.tracks[0].versions.length, 1)
      assert.equal(
        detail.tracks[0].versions[0].audioFile,
        'runs/' + published.record.id + '/audio/track-01-1.wav',
      )
      writeFileSync(join(ev.replaysDir!, 'track-01-1.wav'), 'changed')
      await assert.rejects(app.db.publishSession(s), /摘要不符/)
    }
  } finally {
    await closeStrudelRenderer()
    await app.close()
    rmSync(work, { recursive: true, force: true })
  }
})
