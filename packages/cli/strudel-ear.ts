import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  STRUDEL_PROTOCOL,
  STRUDEL_SAMPLE_RATE,
  STRUDEL_SOUNDS,
  checkStrudelSyntax,
  validateStrudelCode,
} from '../engine/strudel/dsl.ts'
import { STRUDEL_TEST_TRACKS, STRUDEL_TRACKS } from '../engine/strudel/tracks.ts'
import { audioStats, parseWav, waveformPeaks, type AcousticScore } from '../engine/strudel/score.ts'
import { ensure, type Bank } from '../engine/types.ts'

export interface StrudelTrackInfo {
  id: string
  title: string
  level: number
  demo?: boolean
  bpm: number
  cps: number
  durationSec: number
  renderLimit: number
  maxChars: number
  maxLines: number
  description: string
  focus: string
  audioFile: string
  peaks: number[]
  peakDb: number
  rmsDb: number
  referenceCode?: string
}

export interface StrudelTrackResult {
  id: string
  title: string
  code: string
  effectiveChars: number
  lines: number
  rendersUsed: number
  score: AcousticScore
  audioFile?: string
  peaks?: number[]
}

export interface StrudelRunSummary {
  protocol: string
  total: number
  pitch: number
  rhythm: number
  timbre: number
  balance: number
  tracksScored: number
  totalTracks: number
  totalRenders: number
  avgChars: number
}

export interface StrudelRunDetail {
  summary: StrudelRunSummary
  tracks: StrudelTrackResult[]
}

export interface StrudelEarData {
  protocol: string
  sampleRate: number
  sounds: typeof STRUDEL_SOUNDS
  tracks: StrudelTrackInfo[]
}

const scoreSchema = z.strictObject({
  total: z.number().min(0).max(100),
  pitch: z.number().min(0).max(100),
  rhythm: z.number().min(0).max(100),
  timbre: z.number().min(0).max(100),
  balance: z.number().min(0).max(100),
  lagMs: z.number().finite(),
  dbDiff: z.number().finite(),
})

const trackResultSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  code: z.string().min(1),
  effectiveChars: z.int().nonnegative(),
  lines: z.int().nonnegative(),
  rendersUsed: z.int().nonnegative(),
  score: scoreSchema,
  audioFile: z.string().optional(),
  peaks: z.array(z.number().min(0).max(1)).optional(),
})

const runResultsSchema = z.strictObject({
  protocol: z.literal(STRUDEL_PROTOCOL),
  summary: z.strictObject({
    protocol: z.literal(STRUDEL_PROTOCOL),
    total: z.number().min(0).max(100),
    pitch: z.number().min(0).max(100),
    rhythm: z.number().min(0).max(100),
    timbre: z.number().min(0).max(100),
    balance: z.number().min(0).max(100),
    tracksScored: z.int().nonnegative(),
    totalTracks: z.int().positive(),
    totalRenders: z.int().nonnegative(),
    avgChars: z.number().nonnegative(),
  }),
  tracks: z.array(trackResultSchema).min(1),
})

export function compileStrudelEar(folder: string, out: string): {
  bank: Bank
  info: StrudelEarData
} {
  const audioSrcDir = join(folder, 'audio')
  const audioOutDir = join(out, 'audio')
  mkdirSync(audioOutDir, { recursive: true })

  const tracks: StrudelTrackInfo[] = STRUDEL_TRACKS.map((t) => {
    validateStrudelCode(t.referenceCode, { maxChars: t.maxChars, maxLines: t.maxLines })
    checkStrudelSyntax(t.referenceCode, t.durationSec, t.cps)

    const wavName = `${t.id}.wav`
    const srcWav = join(audioSrcDir, wavName)
    ensure(existsSync(srcWav), `缺少预渲染参考音频 ${srcWav}，请先运行 npm run strudel:render-refs`)
    const bytes = readFileSync(srcWav)
    const parsed = parseWav(bytes)
    ensure(parsed.sampleRate === STRUDEL_SAMPLE_RATE, `${wavName} 采样率须为 ${STRUDEL_SAMPLE_RATE}`)
    const stats = audioStats(parsed)
    ensure(!stats.silent, `${wavName} 不可为静音`)
    copyFileSync(srcWav, join(audioOutDir, wavName))

    return {
      id: t.id,
      title: t.title,
      level: t.level,
      ...(t.demo ? { demo: true } : {}),
      bpm: t.bpm,
      cps: t.cps,
      durationSec: t.durationSec,
      renderLimit: t.renderLimit,
      maxChars: t.maxChars,
      maxLines: t.maxLines,
      description: t.description,
      focus: t.focus,
      audioFile: `audio/${wavName}`,
      peaks: waveformPeaks(parsed, 96),
      peakDb: stats.peakDb,
      rmsDb: stats.rmsDb,
      ...(t.demo ? { referenceCode: t.referenceCode } : {}),
    }
  })

  const bank: Bank = {
    questions: STRUDEL_TEST_TRACKS.map((t) => ({
      id: t.id,
      title: t.title,
      type: 'strudel',
      difficulty: String(t.level),
      prompt: `${t.description}\n考察重点：${t.focus}\n时长：${t.durationSec}s，渲染上限：${t.renderLimit} 次，有效字符上限：${t.maxChars}。`,
    })),
    keys: Object.fromEntries(
      STRUDEL_TEST_TRACKS.map((t) => [t.id, { answer: t.referenceCode }]),
    ),
  }

  return {
    bank,
    info: {
      protocol: STRUDEL_PROTOCOL,
      sampleRate: STRUDEL_SAMPLE_RATE,
      sounds: STRUDEL_SOUNDS,
      tracks,
    },
  }
}

export function compileStrudelRun(
  runPath: string,
  outDir: string,
  runKey: string,
): StrudelRunDetail {
  const raw = JSON.parse(readFileSync(join(runPath, 'results.json'), 'utf8'))
  const parsed = runResultsSchema.parse(raw)
  const audioInDir = join(runPath, 'audio')
  const audioOutDir = join(outDir, 'runs', runKey, 'audio')
  const tracks: StrudelTrackResult[] = parsed.tracks.map((tr) => {
    const srcWav = join(audioInDir, `${tr.id}.wav`)
    let audioFile: string | undefined
    let peaks = tr.peaks
    if (existsSync(srcWav)) {
      mkdirSync(audioOutDir, { recursive: true })
      copyFileSync(srcWav, join(audioOutDir, `${tr.id}.wav`))
      audioFile = `runs/${runKey}/audio/${tr.id}.wav`
      if (!peaks) peaks = waveformPeaks(parseWav(readFileSync(srcWav)), 96)
    }
    return {
      ...tr,
      ...(audioFile ? { audioFile } : {}),
      ...(peaks ? { peaks } : {}),
    }
  })
  return {
    summary: parsed.summary,
    tracks,
  }
}

export async function renderReferenceAudioFiles(repoRoot: string) {
  const { createStrudelRenderer } = await import('../engine/local/strudel-renderer.ts')
  const outDir = join(repoRoot, 'content/benchmarks/strudel-ear/audio')
  mkdirSync(outDir, { recursive: true })
  const renderer = await createStrudelRenderer()
  try {
    const report: Array<{
      id: string
      title: string
      ms: number
      scheduled: number
      peakDb: number
      rmsDb: number
      bytes: number
    }> = []
    for (const track of STRUDEL_TRACKS) {
      validateStrudelCode(track.referenceCode, {
        maxChars: track.maxChars,
        maxLines: track.maxLines,
      })
      checkStrudelSyntax(track.referenceCode, track.durationSec, track.cps)
      const res = await renderer.render({
        code: track.referenceCode,
        durationSec: track.durationSec,
        cps: track.cps,
        sampleRate: STRUDEL_SAMPLE_RATE,
      })
      ensure(!res.stats.silent, `${track.id} 渲染结果为静音`)
      writeFileSync(join(outDir, `${track.id}.wav`), res.wav)
      report.push({
        id: track.id,
        title: track.title,
        ms: res.ms,
        scheduled: res.scheduled,
        peakDb: res.stats.peakDb,
        rmsDb: res.stats.rmsDb,
        bytes: res.wav.length,
      })
    }
    return report
  } finally {
    await renderer.close()
  }
}
