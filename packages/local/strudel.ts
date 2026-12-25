import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import {
  STRUDEL_PROTOCOL,
  STRUDEL_SAMPLE_RATE,
  STRUDEL_SOUNDS,
  soundsGuideMarkdown,
  validateStrudelCode,
  type StrudelTrackSpec,
} from '@llmbench/engine/strudel/dsl'
import type { checkStrudelSyntax } from '@llmbench/engine/strudel/pattern'
import { STRUDEL_DEMO_TRACK, STRUDEL_TEST_TRACKS } from '@llmbench/engine/strudel/tracks'
import { strudelSuite, summarizeStrudelRun } from '@llmbench/engine/strudel/results'
import { parseWav, scoreAudio, waveformPeaks } from '@llmbench/engine/strudel/score'
import { createStrudelRenderer, type StrudelRenderer } from '@llmbench/publishing/strudel-renderer'
import { repository, type RepositoryPaths } from '@llmbench/publishing/paths'
import { Problem, type Context, type Job, type Project } from '@llmbench/engine/project'

const referenceWav = (paths: RepositoryPaths, id: string) =>
  join(paths.content, 'benchmarks/strudel-ear/audio', `${id}.wav`)

interface StrudelSessionState {
  renders: Record<string, number>
}

function saveJson(path: string, data: unknown) {
  writeFileSync(path + '.tmp', JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

function openState(ctx: Context, tracks: StrudelTrackSpec[]) {
  const path = join(ctx.dir, 'strudel-state.json')
  const state: StrudelSessionState = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as StrudelSessionState)
    : {
        renders: Object.fromEntries([STRUDEL_DEMO_TRACK, ...tracks].map((t) => [t.id, 0])),
      }
  const save = () => saveJson(path, state)
  if (!existsSync(path)) save()
  return { state, save }
}

const scopes = [
  {
    id: 'all',
    title: `全部正式曲目 · ${STRUDEL_TEST_TRACKS.length} 首（Lv.1～Lv.5）`,
    tracks: STRUDEL_TEST_TRACKS,
  },
  ...STRUDEL_TEST_TRACKS.map((t) => ({
    id: t.id,
    title: `${t.id} · ${t.title}（Lv.${t.level} · 限 ${t.renderLimit} 次渲染）`,
    tracks: [t],
  })),
]

function resolveScope(option: string) {
  const preset = scopes.find((s) => s.id === (option || 'all'))
  if (preset) return preset
  const ids = option.split(/-(?=track-)/)
  const tracks = STRUDEL_TEST_TRACKS.filter((t) => ids.includes(t.id))
  if (tracks.length) {
    const suite = strudelSuite(tracks.map((t) => t.id))
    if (suite.id === option) return { ...suite, tracks }
  }
  throw new Problem('未知听音复现曲目范围')
}

function selectedTracks(ctx: Context) {
  return resolveScope(ctx.option).tracks
}

// Mini notation may expand a small expression into a large schedule. Limit the
// lifetime and heap of the disposable worker independently of the HTTP server.
async function checkPattern(ctx: Context, track: StrudelTrackSpec, code: string) {
  ctx.signal.throwIfAborted()
  const worker = new Worker(new URL('./strudel-check.worker.ts', import.meta.url), {
    workerData: { code, durationSec: track.durationSec, cps: track.cps },
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
    env: {},
    execArgv: [],
    stdout: true,
    stderr: true,
  })
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(4000)])
  try {
    return await new Promise<ReturnType<typeof checkStrudelSyntax>>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(Error('模式展开已取消或超时')), { once: true })
      worker.once('error', () => reject(Error('模式展开失败或超出内存上限')))
      worker.once('exit', () => reject(Error('模式展开意外中断')))
      worker.once('message', (result) =>
        result.error ? reject(Error(result.error)) : resolve(result),
      )
    })
  } finally {
    await worker.terminate()
  }
}

function parseObject(data: Buffer): Record<string, unknown> {
  try {
    const v = JSON.parse(data.toString())
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
  } catch {}
  throw new Problem('请求体须为 JSON 对象')
}

async function validateSubmissionMap(
  ctx: Context,
  tracks: StrudelTrackSpec[],
  obj: Record<string, unknown>,
) {
  const missing = tracks.filter((t) => typeof obj[t.id] !== 'string' || !String(obj[t.id]).trim())
  if (missing.length) {
    throw new Problem(
      '请提交全部选定曲目的 Strudel 代码，缺少：' + missing.map((t) => t.id).join(', '),
      422,
    )
  }
  const extra = Object.keys(obj).filter((k) => !tracks.some((t) => t.id === k))
  if (extra.length) throw new Problem('包含不在本次评测范围内的曲目：' + extra.join(', '), 422)

  const checked = []
  for (const t of tracks) {
    const code = String(obj[t.id])
    try {
      const metrics = validateStrudelCode(code, { maxChars: t.maxChars, maxLines: t.maxLines })
      const syntax = await checkPattern(ctx, t, code)
      checked.push({ track: t, code, metrics, syntax })
    } catch (e) {
      throw new Problem(`${t.id} (${t.title}) 校验失败：${(e as Error).message}`, 422)
    }
  }
  return checked
}

let sharedRenderer: Promise<StrudelRenderer> | null = null
async function getRenderer() {
  if (!sharedRenderer) {
    sharedRenderer = createStrudelRenderer().catch((err) => {
      sharedRenderer = null
      throw err
    })
  }
  return sharedRenderer
}

export async function closeStrudelRenderer() {
  const cur = sharedRenderer
  sharedRenderer = null
  if (cur) {
    const r = await cur.catch(() => null)
    await r?.close()
  }
}

async function getDrySoundWav(soundId: string, paths: RepositoryPaths) {
  const spec = STRUDEL_SOUNDS.find((s) => s.id === soundId)
  if (!spec) throw new Problem('未知内置音色：' + soundId, 404)
  const drySoundCacheDir = join(paths.generated, 'strudel-sounds', STRUDEL_PROTOCOL)
  mkdirSync(drySoundCacheDir, { recursive: true })
  const cacheFile = join(drySoundCacheDir, `${spec.id}.wav`)
  if (existsSync(cacheFile)) return readFileSync(cacheFile)
  const renderer = await getRenderer()
  const out = await renderer.render({
    code: spec.previewCode,
    durationSec: 1.5,
    cps: 0.5,
    sampleRate: STRUDEL_SAMPLE_RATE,
  })
  writeFileSync(cacheFile, out.wav)
  return out.wav
}

export function createStrudelProject(paths: RepositoryPaths = repository): Project {
  return {
    id: 'strudel-ear',
    title: '听音复现 · Strudel Ear',
    filename: 'patterns.json',
    optionTitle: (option) => resolveScope(option).title,
    options: scopes.map(({ id, title }) => ({ id, title })),
    task(ctx) {
      const tracks = selectedTracks(ctx)
      const first = tracks[0]
      return `请根据目标音频编写简洁的 Strudel 代码复现原曲（共 ${tracks.length} 首正式曲目 + 1 首公开示范曲 \`demo-00\`）。你可以使用本地 Python/DSP 工具分析目标音频和渲染结果，但**严格限制每曲的有效代码长度与离线 REPL 渲染次数**。

\`\`\`sh
# 1. 下载离线音色库说明书与曲目清单（含 demo-00 参考代码与各曲目限制）
curl -fsS "$BASE/sounds" -o SOUNDS.md
curl -fsS "$BASE/tracks" -o tracks.json
# 下载任意内置音色的 1.5 秒标准干声参考（不消耗渲染次数）：
curl -fsS "$BASE/sounds/bd.wav" -o bd.wav
curl -fsS "$BASE/sounds/epiano.wav" -o epiano.wav

# 2. 下载示范曲与正式曲目的目标音频
curl -fsS "$BASE/tracks/demo-00/audio" -o demo-00.wav
curl -fsS "$BASE/tracks/${first.id}/audio" -o ${first.id}.wav

# 3. 免费静态检查（校验字符上限、API 白名单与语法，不扣渲染次数）：
curl -sS -d '{"track":"${first.id}","code":"..."}' "$BASE/check"

# 4. 调用离线 Strudel REPL 渲染（消耗该曲 1 次渲染额度，直接返回立体声 WAV）：
curl -sS -D render-headers.txt -d '{"track":"${first.id}","code":"..."}' "$BASE/render" -o attempt.wav

# 5. 全部曲目完成后，整理 patterns.json（以曲目 ID 为键、Strudel 代码字符串为值）：
curl -sS --data-binary @patterns.json "$BASE/check"
curl -sS --data-binary @patterns.json "$BASE/test"
\`\`\`

重要提醒：
- /test 仅检查整套提交能否展开，不生成音频或评分。选择检查通过的版本调用 /submit 冻结，之后由组织者评分。
- 仅使用 \`SOUNDS.md\` 中列出的离线内置音色与效果器，禁止手写循环、外链采样或底层 Web Audio API。
- \`/render\` 只返回渲染后的 WAV，不泄露官方得分；请结合本地波形/频谱分析定位音高、节奏、滤波与平衡差异，在有限渲染次数内高效迭代。`
    },
    status(ctx) {
      const tracks = selectedTracks(ctx)
      const { state } = openState(ctx, tracks)
      return {
        protocol: STRUDEL_PROTOCOL,
        sampleRate: STRUDEL_SAMPLE_RATE,
        tracks: tracks.map((t) => ({
          id: t.id,
          title: t.title,
          level: t.level,
          renderLimit: t.renderLimit,
          rendersUsed: state.renders[t.id] ?? 0,
          remaining: Math.max(0, t.renderLimit - (state.renders[t.id] ?? 0)),
          maxChars: t.maxChars,
          maxLines: t.maxLines,
        })),
      }
    },
    async route(ctx, method, path, query, data) {
      const tracks = selectedTracks(ctx)
      const { state, save } = openState(ctx, tracks)

      if (method === 'GET' && path === '/sounds') {
        return { body: soundsGuideMarkdown(), type: 'text/markdown; charset=utf-8' }
      }
      const soundMatch = path.match(/^\/sounds\/([a-z0-9_-]+)\.wav$/)
      if (method === 'GET' && soundMatch) {
        const wav = await getDrySoundWav(soundMatch[1], paths)
        return { body: wav, type: 'audio/wav', filename: `${soundMatch[1]}.wav` }
      }
      if (method === 'GET' && path === '/tracks') {
        const pack = (t: StrudelTrackSpec, includeRef: boolean) => ({
          id: t.id,
          title: t.title,
          level: t.level,
          ...(t.demo ? { demo: true } : {}),
          bpm: t.bpm,
          cps: t.cps,
          durationSec: t.durationSec,
          sampleRate: STRUDEL_SAMPLE_RATE,
          maxChars: t.maxChars,
          maxLines: t.maxLines,
          renderLimit: t.renderLimit,
          rendersUsed: state.renders[t.id] ?? 0,
          remaining: Math.max(0, t.renderLimit - (state.renders[t.id] ?? 0)),
          description: t.description,
          focus: t.focus,
          ...(includeRef ? { referenceCode: t.referenceCode } : {}),
        })
        return {
          body: {
            protocol: STRUDEL_PROTOCOL,
            sampleRate: STRUDEL_SAMPLE_RATE,
            demo: pack(STRUDEL_DEMO_TRACK, true),
            tracks: tracks.map((t) => pack(t, false)),
          },
        }
      }
      const audioMatch = path.match(/^\/tracks\/([a-z0-9-]+)\/audio$/)
      if (method === 'GET' && audioMatch) {
        const id = audioMatch[1]
        const allowed = id === STRUDEL_DEMO_TRACK.id || tracks.some((t) => t.id === id)
        if (!allowed) throw new Problem('未知曲目：' + id, 404)
        const wavPath = referenceWav(paths, id)
        if (!existsSync(wavPath)) throw new Problem('目标参考音频缺失：' + id, 500)
        return { body: readFileSync(wavPath), type: 'audio/wav', filename: `${id}.wav` }
      }

      if (method === 'POST' && path === '/render') {
        const obj = parseObject(data)
        const trackId = typeof obj.track === 'string' ? obj.track : ''
        const code = typeof obj.code === 'string' ? obj.code : ''
        const track =
          trackId === STRUDEL_DEMO_TRACK.id
            ? STRUDEL_DEMO_TRACK
            : tracks.find((t) => t.id === trackId)
        if (!track) throw new Problem('未知曲目 ID：' + trackId)
        const used = state.renders[track.id] ?? 0
        if (used >= track.renderLimit) {
          throw new Problem(
            `${track.id} 已用完 ${track.renderLimit} 次渲染额度，请整理最终代码提交`,
            409,
          )
        }
        // Validate code before burning a render credit!
        let metrics
        let syntax
        try {
          metrics = validateStrudelCode(code, {
            maxChars: track.maxChars,
            maxLines: track.maxLines,
          })
          syntax = await checkPattern(ctx, track, code)
        } catch (e) {
          throw new Problem((e as Error).message, 422)
        }

        const renderer = await getRenderer()
        let rendered
        try {
          rendered = await renderer.render({
            code,
            durationSec: track.durationSec,
            cps: track.cps,
            sampleRate: STRUDEL_SAMPLE_RATE,
          })
        } catch (e) {
          throw new Problem('Strudel 离线渲染失败：' + ((e as Error).message || String(e)), 422)
        }
        const nextUsed = used + 1
        state.renders[track.id] = nextUsed
        save()

        const rendersDir = join(ctx.dir, 'renders')
        mkdirSync(rendersDir, { recursive: true })
        writeFileSync(join(rendersDir, `${track.id}-${nextUsed}.wav`), rendered.wav)
        writeFileSync(join(rendersDir, `${track.id}-${nextUsed}.js`), code, 'utf8')

        if (query.get('format') === 'json') {
          return {
            body: {
              track: track.id,
              used: nextUsed,
              remaining: track.renderLimit - nextUsed,
              metrics,
              events: syntax.events,
              renderMs: rendered.ms,
              stats: rendered.stats,
              wavBase64: rendered.wav.toString('base64'),
            },
          }
        }
        return {
          body: rendered.wav,
          type: 'audio/wav',
          filename: `${track.id}-render-${nextUsed}.wav`,
        }
      }
    },
    async check(ctx, data) {
      const tracks = selectedTracks(ctx)
      const obj = parseObject(data)
      // Support either single-track check { track, code } or full submission map { "track-01": "..." }
      if (typeof obj.track === 'string' && typeof obj.code === 'string') {
        const track =
          obj.track === STRUDEL_DEMO_TRACK.id
            ? STRUDEL_DEMO_TRACK
            : tracks.find((t) => t.id === obj.track)
        if (!track) throw new Problem('未知曲目 ID：' + obj.track)
        try {
          const metrics = validateStrudelCode(obj.code, {
            maxChars: track.maxChars,
            maxLines: track.maxLines,
          })
          const syntax = await checkPattern(ctx, track, obj.code)
          return {
            ok: true,
            track: track.id,
            metrics,
            limits: { maxChars: track.maxChars, maxLines: track.maxLines },
            events: syntax.events,
            effectiveCps: syntax.effectiveCps,
          }
        } catch (e) {
          throw new Problem((e as Error).message, 422)
        }
      }
      const validated = await validateSubmissionMap(ctx, tracks, obj)
      return {
        ok: true,
        count: validated.length,
        tracks: validated.map((v) => ({
          id: v.track.id,
          effectiveChars: v.metrics.effectiveChars,
          lines: v.metrics.lines,
          events: v.syntax.events,
        })),
      }
    },
    async test(ctx, data) {
      const tracks = selectedTracks(ctx)
      const checked = await validateSubmissionMap(ctx, tracks, parseObject(data))
      return {
        eligible: true,
        summary: checked.length + ' 首曲目检查通过，冻结后由组织者评分',
        rows: checked.map(({ track, metrics, syntax }) => ({
          曲目: track.title,
          字符: metrics.effectiveChars,
          行数: metrics.lines,
          事件: syntax.events,
        })),
      }
    },
  }
}
export const strudelEarProject = createStrudelProject()

// Called only by the organizer on the verified, frozen payload.
export async function evaluateStrudel(ctx: Job, data: Buffer, paths: RepositoryPaths = repository) {
  const tracks = selectedTracks(ctx)
  const { state } = openState(ctx, tracks)
  const validated = await validateSubmissionMap(ctx, tracks, parseObject(data))
  const renderer = await getRenderer()

  const audioOutDir = join(ctx.work, 'audio')
  mkdirSync(audioOutDir, { recursive: true })
  const results: {
    id: string
    title: string
    code: string
    effectiveChars: number
    lines: number
    rendersUsed: number
    score: ReturnType<typeof scoreAudio>
    peaks: number[]
  }[] = []
  ctx.progress(0, validated.length, '正在离线渲染并计算 4 维声学还原度')

  for (let i = 0; i < validated.length; i++) {
    ctx.signal.throwIfAborted()
    const { track, code, metrics } = validated[i]
    ctx.progress(i, validated.length, `渲染评分 ${track.id} · ${track.title}`)
    const refWavPath = referenceWav(paths, track.id)
    if (!existsSync(refWavPath)) throw new Problem('缺少参考音频：' + track.id, 500)
    const refWav = readFileSync(refWavPath)

    const rendered = await renderer.render({
      code,
      durationSec: track.durationSec,
      cps: track.cps,
      sampleRate: STRUDEL_SAMPLE_RATE,
    })
    const wavName = `${track.id}.wav`
    writeFileSync(join(audioOutDir, wavName), rendered.wav)
    const sc = scoreAudio(refWav, rendered.wav)
    const peaks = waveformPeaks(parseWav(rendered.wav), 96)
    const rendersUsed = state.renders[track.id] ?? 0
    results.push({
      id: track.id,
      title: track.title,
      code,
      effectiveChars: metrics.effectiveChars,
      lines: metrics.lines,
      rendersUsed,
      score: sc,
      peaks,
    })
    ctx.progress(i + 1, validated.length)
  }

  const summary = summarizeStrudelRun(results, STRUDEL_TEST_TRACKS.length, STRUDEL_PROTOCOL)
  const resultsPath = join(ctx.work, 'scores.json')
  saveJson(resultsPath, { protocol: STRUDEL_PROTOCOL, summary, tracks: results })
  return { resultsPath, replaysDir: audioOutDir, summary }
}
