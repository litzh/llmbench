import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { root as repoRoot } from '../packages/cli/build.ts'
import {
  STRUDEL_SAMPLE_RATE,
  checkStrudelSyntax,
  validateStrudelCode,
} from '../packages/engine/strudel/dsl.ts'
import { STRUDEL_TEST_TRACKS, STRUDEL_TRACKS } from '../packages/engine/strudel/tracks.ts'
import {
  audioStats,
  encodeWavFromChannels,
  parseWav,
  scoreAudio,
} from '../packages/engine/strudel/score.ts'
import { closeStrudelRenderer, strudelEarProject } from '../packages/engine/local/strudel.ts'
import { serve } from '../packages/engine/local/server.ts'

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
    () => validateStrudelCode('samples("https://evil.test/map.json"); s("bd")', { maxChars: 200, maxLines: 10 }),
    /禁止加载外部采样包/,
  )
  assert.throws(
    () => validateStrudelCode('new OfflineAudioContext(2, 100, 22050)', { maxChars: 200, maxLines: 10 }),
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

test('本地控制台 strudel-ear 接口：曲目清单、音频下载、音色说明书与免费静态检查', async () => {
  const work = mkdtempSync(join(tmpdir(), 'llmbench-strudel-'))
  const app = await serve(work, 0, [strudelEarProject], 'local', repoRoot)
  const adminHeaders = {
    Authorization: 'Bearer ' + app.db.admin,
    'Content-Type': 'application/json',
  }
  try {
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

    // Optional Chromium end-to-end /render + /test check when Chrome is installed locally
    const chromeAvailable =
      existsSync('/usr/bin/google-chrome') ||
      existsSync('/usr/bin/chromium') ||
      !!process.env.CHROMIUM_BIN
    if (chromeAvailable) {
      const renderRes = await fetch(base + '/render?format=json', {
        method: 'POST',
        body: JSON.stringify({
          track: 'track-01',
          code: STRUDEL_TEST_TRACKS[0].referenceCode,
        }),
      })
      assert.equal(renderRes.status, 200)
      const renderData = (await renderRes.json()) as { used: number; remaining: number; wavBase64: string }
      assert.equal(renderData.used, 1)
      assert.equal(renderData.remaining, STRUDEL_TEST_TRACKS[0].renderLimit - 1)
      assert.ok(renderData.wavBase64.length > 1000)

      const testRes = await fetch(base + '/test', {
        method: 'POST',
        body: JSON.stringify({ 'track-01': STRUDEL_TEST_TRACKS[0].referenceCode }),
      })
      assert.equal(testRes.status, 202)
      const { testId } = (await testRes.json()) as { testId: string }
      let report: { status: string; eligible: boolean; details?: { summary: { total: number } } } | undefined
      for (let i = 0; i < 120; i++) {
        report = (await (await fetch(`${base}/results/${testId}`)).json()) as typeof report
        if (report?.status === 'completed' || report?.status === 'failed') break
        await new Promise((r) => setTimeout(r, 100))
      }
      assert.equal(report?.status, 'completed')
      assert.equal(report?.eligible, true)
      assert.equal(report?.details?.summary.total, 100)
    }
  } finally {
    await closeStrudelRenderer()
    await app.close()
    rmSync(work, { recursive: true, force: true })
  }
})
