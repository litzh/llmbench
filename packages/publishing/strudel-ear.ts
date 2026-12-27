import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  STRUDEL_PROTOCOL,
  STRUDEL_SAMPLE_RATE,
  STRUDEL_SOUNDS,
  validateStrudelCode,
} from 'strudel-ear/dsl'
import { checkStrudelSyntax } from 'strudel-ear/pattern'
import {
  STRUDEL_DEMO_TRACK,
  STRUDEL_TEST_TRACKS,
  STRUDEL_TRACKS,
} from '@llmbench/engine/strudel/tracks'
import {
  audioStats,
  parseWav,
  scoreAudio,
  waveformPeaks,
  type AcousticScore,
} from 'strudel-ear/score'
import {
  strudelSuite,
  summarizeStrudelRun,
  type StrudelRunSummary,
} from '@llmbench/engine/strudel/results'
import { ensure } from '@llmbench/common'
import type { Bank } from '@llmbench/engine/types'

export type { StrudelRunSummary }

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
  versions?: { code: string; audioFile: string }[]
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
  versions: z
    .array(z.strictObject({ code: z.string().min(1).max(16384) }))
    .max(100)
    .optional(),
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

export function readStrudelReport(file: string) {
  const report = runResultsSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  const suite = strudelSuite(report.tracks.map((tr) => tr.id))
  for (const row of report.tracks) {
    const track = STRUDEL_TEST_TRACKS.find((t) => t.id === row.id)!
    ensure(row.rendersUsed <= track.renderLimit, row.id + ' 超出渲染额度')
    if (row.versions) {
      ensure(row.versions.length === row.rendersUsed, row.id + ' 试听历史与渲染次数不符')
      for (const version of row.versions) validateStrudelCode(version.code, track)
    }
  }
  return { report, suite }
}

function trackAudio(bytes: Buffer, track: { id: string; durationSec: number }) {
  const wav = parseWav(bytes)
  ensure(
    wav.sampleRate === STRUDEL_SAMPLE_RATE &&
      wav.channels === 2 &&
      wav.frames === Math.ceil(track.durationSec * STRUDEL_SAMPLE_RATE),
    `${track.id} 音频须为 ${STRUDEL_SAMPLE_RATE} Hz 立体声且与目标时长一致`,
  )
  return wav
}

export function compileStrudelEar(
  folder: string,
  out: string,
): {
  bank: Bank
  info: StrudelEarData
} {
  const audioSrcDir = join(folder, 'audio')
  const audioOutDir = join(out, 'audio')
  mkdirSync(audioOutDir, { recursive: true })

  const audioHashes = new Map<string, string>()
  const tracks: StrudelTrackInfo[] = STRUDEL_TRACKS.map((t) => {
    validateStrudelCode(t.referenceCode, { maxChars: t.maxChars, maxLines: t.maxLines })
    checkStrudelSyntax(t.referenceCode, t.durationSec, t.cps)

    const wavName = `${t.id}.wav`
    const srcWav = join(audioSrcDir, wavName)
    ensure(existsSync(srcWav), `缺少预渲染参考音频 ${srcWav}，请先运行 npm run strudel:render-refs`)
    const bytes = readFileSync(srcWav)
    const parsed = trackAudio(bytes, t)
    audioHashes.set(t.id, createHash('sha256').update(bytes).digest('hex'))
    const stats = audioStats(parsed)
    ensure(!stats.silent, `${wavName} 不可为静音`)
    writeFileSync(join(audioOutDir, wavName), bytes)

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
      protocol: STRUDEL_PROTOCOL,
      audioHash: audioHashes.get(t.id),
      demoAudioHash: audioHashes.get(STRUDEL_DEMO_TRACK.id),
      difficulty: String(t.level),
      prompt: `${t.description}\n考察重点：${t.focus}\n时长：${t.durationSec}s，渲染上限：${t.renderLimit} 次，有效字符上限：${t.maxChars}，有效行数上限：${t.maxLines}。`,
    })),
    // A submission is judged against the target audio, never by matching source code.
    keys: {},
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
  const { report: parsed, suite } = readStrudelReport(join(runPath, 'results.json'))
  const audioInDir = join(runPath, 'audio')
  const audioOutDir = join(outDir, 'runs', runKey, 'audio')
  mkdirSync(audioOutDir, { recursive: true })
  // Derive the public report from the canonical tracks and audio. Ignore supplied
  // scores, waveform, file names and summary even when they are well-formed.
  const tracks: StrudelTrackResult[] = suite.ids.map((id) => {
    const track = STRUDEL_TEST_TRACKS.find((t) => t.id === id)!
    const { code, rendersUsed, versions } = parsed.tracks.find((tr) => tr.id === id)!
    const { effectiveChars, lines } = validateStrudelCode(code, track)
    const name = `${id}.wav`
    const source = join(audioInDir, name)
    ensure(existsSync(source), `缺少听音复现渲染音频 audio/${name}`)
    const bytes = readFileSync(source)
    const wav = trackAudio(bytes, track)
    const score = scoreAudio(readFileSync(join(outDir, 'audio', name)), bytes)
    writeFileSync(join(audioOutDir, name), bytes)
    const history = versions?.map(({ code }, index) => {
      const take = id + '-' + (index + 1) + '.wav'
      const bytes = readFileSync(join(audioInDir, take))
      trackAudio(bytes, track)
      writeFileSync(join(audioOutDir, take), bytes)
      return { code, audioFile: 'runs/' + runKey + '/audio/' + take }
    })
    return {
      ...(history ? { versions: history } : {}),
      id,
      title: track.title,
      code,
      effectiveChars,
      lines,
      rendersUsed,
      score,
      audioFile: `runs/${runKey}/audio/${name}`,
      peaks: waveformPeaks(wav, 96),
    }
  })
  return {
    summary: summarizeStrudelRun(tracks, STRUDEL_TEST_TRACKS.length, STRUDEL_PROTOCOL),
    tracks,
  }
}

export async function renderReferenceAudioFiles(repoRoot: string) {
  const { createStrudelRenderer } = await import('strudel-ear/renderer')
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
