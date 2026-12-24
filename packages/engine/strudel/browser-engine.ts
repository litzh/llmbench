import {
  registerSynthSounds,
  registerZZFXSounds,
  setAudioContext,
  setSuperdoughAudioController,
  initAudio,
  resetGlobalEffects,
  superdough,
  getAudioContext,
  registerSound,
  onceEnded,
} from 'superdough'
import { encodeWavFromChannels } from './score.ts'

import PatternWorker from './pattern.worker.ts?worker&inline'
import type { expandStrudel, PatternInput } from './pattern.ts'

function deterministicNoiseBuffer(ctx: BaseAudioContext, dur: number, seed: number) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur))
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  let s = seed >>> 0
  for (let i = 0; i < len; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    data[i] = s / 2147483648 - 1
  }
  return buf
}

function freqFromHap(value: Record<string, unknown>, fallback = 261.63) {
  const n = value.note ?? value.freq
  if (typeof value.freq === 'number' && Number.isFinite(value.freq)) return value.freq
  if (typeof n === 'number' && Number.isFinite(n)) return 440 * 2 ** ((n - 69) / 12)
  if (typeof n === 'string') {
    const match = /^([a-gA-G])([#b]?)(-?\d)$/.exec(n.trim())
    if (match) {
      const base: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }
      let semi = base[match[1].toLowerCase()]
      if (match[2] === '#') semi += 1
      if (match[2] === 'b') semi -= 1
      const midi = (Number(match[3]) + 1) * 12 + semi
      return 440 * 2 ** ((midi - 69) / 12)
    }
  }
  return fallback
}

// SuperDough normally generates random impulse responses. Keep a seeded stereo
// response per room size and per context, without changing global randomness.
function installOfflineReverb(ctx: OfflineAudioContext) {
  const rooms = new Map<number, AudioBuffer>()
  Object.assign(ctx, {
    createReverb(size = 2) {
      const seconds = Math.min(8, Math.max(0.1, Number(size)))
      if (!Number.isFinite(seconds)) throw Error('无效的 roomsize')
      if (!rooms.has(seconds)) {
        const frames = Math.round(ctx.sampleRate * seconds)
        const ir = ctx.createBuffer(2, frames, ctx.sampleRate)
        for (let ch = 0; ch < 2; ch++) {
          const samples = ir.getChannelData(ch)
          let seed = 0x157ac + ch
          let low = 0
          for (let i = 0; i < frames; i++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
            const noise = seed / 2147483648 - 1
            const t = i / frames
            low += (noise - low) * (1 - t * 0.85)
            samples[i] = low * Math.min(1, i / (ctx.sampleRate * 0.03)) * Math.exp(-6.91 * t)
          }
        }
        rooms.set(seconds, ir)
      }
      const node = ctx.createConvolver()
      node.buffer = rooms.get(seconds)!
      return node
    },
  })
}

// Curated deterministic offline drum + melodic instrument bank.
// Shared identically between headless Chromium judge and interactive browser player!
export function registerCuratedOfflineSounds() {
  // The stock supersaw worklet also randomizes each voice's starting phase.
  registerSound(
    'supersaw',
    (t: number, value: Record<string, unknown>, onended: () => void) => {
      const ctx: OfflineAudioContext = getAudioContext()
      const hz = freqFromHap(value)
      const end = t + Math.max(0.02, Number(value.duration ?? 0.25))
      const env = ctx.createGain()
      env.gain.setValueAtTime(0, t)
      env.gain.linearRampToValueAtTime(0.35, t + 0.005)
      env.gain.linearRampToValueAtTime(0.24, Math.min(t + 0.05, end))
      env.gain.setValueAtTime(0.24, end)
      env.gain.linearRampToValueAtTime(0, end + 0.02)
      const voices = [-1, -0.45, 0, 0.45, 1].map((offset, i) => {
        const osc = ctx.createOscillator()
        osc.type = 'sawtooth'
        osc.frequency.value = hz
        osc.detune.value = offset * Number(value.detune ?? 0.18) * 100
        const pan = ctx.createStereoPanner()
        pan.pan.value = offset * 0.6
        osc.connect(pan).connect(env)
        osc.start(t + i * 0.00037)
        osc.stop(end + 0.021)
        return osc
      })
      onceEnded(voices[0], onended)
      return { node: env, stop: (time: number) => voices.forEach((osc) => osc.stop(time)) }
    },
    { type: 'synth' },
  )
  // --- Drums ---
  registerSound(
    'bd',
    (t: number, value: Record<string, number>, onended: () => void) => {
      const ctx = getAudioContext()
      const dur = Math.min(value.decay ?? 0.28, 1.0)
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(150, t)
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.085)
      g.gain.setValueAtTime(0.0001, t)
      g.gain.linearRampToValueAtTime(1.0, t + 0.003)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      osc.connect(g)
      osc.start(t)
      osc.stop(t + dur + 0.01)
      onceEnded(osc, onended)
      return { node: g, stop: (endTime: number) => osc.stop(endTime) }
    },
    { type: 'synth' },
  )

  registerSound(
    'sd',
    (t: number, value: Record<string, number>, onended: () => void) => {
      const ctx = getAudioContext()
      const dur = Math.min(value.decay ?? 0.22, 1.0)
      const out = ctx.createGain()
      const src = ctx.createBufferSource()
      src.buffer = deterministicNoiseBuffer(ctx, dur, 0x51a3e1)
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.setValueAtTime(1850, t)
      bp.Q.setValueAtTime(0.9, t)
      const ng = ctx.createGain()
      ng.gain.setValueAtTime(0.85, t)
      ng.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      src.connect(bp)
      bp.connect(ng)
      ng.connect(out)
      const osc = ctx.createOscillator()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(210, t)
      osc.frequency.exponentialRampToValueAtTime(110, t + 0.08)
      const og = ctx.createGain()
      og.gain.setValueAtTime(0.65, t)
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12)
      osc.connect(og)
      og.connect(out)
      src.start(t)
      src.stop(t + dur + 0.01)
      osc.start(t)
      osc.stop(t + 0.13)
      onceEnded(src, onended)
      return {
        node: out,
        stop: (endTime: number) => {
          src.stop(endTime)
          osc.stop(endTime)
        },
      }
    },
    { type: 'synth' },
  )

  registerSound(
    'hh',
    (t: number, value: Record<string, number>, onended: () => void) => {
      const ctx = getAudioContext()
      const dur = Math.min(value.decay ?? 0.065, 0.5)
      const src = ctx.createBufferSource()
      src.buffer = deterministicNoiseBuffer(ctx, dur, 0x771234)
      const hp = ctx.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.setValueAtTime(7500, t)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.45, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      src.connect(hp)
      hp.connect(g)
      src.start(t)
      src.stop(t + dur + 0.01)
      onceEnded(src, onended)
      return { node: g, stop: (endTime: number) => src.stop(endTime) }
    },
    { type: 'synth' },
  )

  registerSound(
    'oh',
    (t: number, value: Record<string, number>, onended: () => void) => {
      const ctx = getAudioContext()
      const dur = Math.min(value.decay ?? 0.32, 1.0)
      const src = ctx.createBufferSource()
      src.buffer = deterministicNoiseBuffer(ctx, dur, 0x991234)
      const hp = ctx.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.setValueAtTime(6500, t)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.42, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      src.connect(hp)
      hp.connect(g)
      src.start(t)
      src.stop(t + dur + 0.01)
      onceEnded(src, onended)
      return { node: g, stop: (endTime: number) => src.stop(endTime) }
    },
    { type: 'synth' },
  )

  registerSound(
    'cp',
    (t: number, _value: Record<string, number>, onended: () => void) => {
      const ctx = getAudioContext()
      const dur = 0.24
      const src = ctx.createBufferSource()
      src.buffer = deterministicNoiseBuffer(ctx, dur, 0x44cafe)
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.setValueAtTime(1400, t)
      bp.Q.setValueAtTime(1.4, t)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, t)
      for (const off of [0, 0.012, 0.024]) {
        g.gain.setValueAtTime(0.75, t + off)
        g.gain.exponentialRampToValueAtTime(0.08, t + off + 0.011)
      }
      g.gain.setValueAtTime(0.8, t + 0.036)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      src.connect(bp)
      bp.connect(g)
      src.start(t)
      src.stop(t + dur + 0.01)
      onceEnded(src, onended)
      return { node: g, stop: (endTime: number) => src.stop(endTime) }
    },
    { type: 'synth' },
  )

  registerSound(
    'rim',
    (t: number, _value: Record<string, number>, onended: () => void) => {
      const ctx = getAudioContext()
      const dur = 0.055
      const osc = ctx.createOscillator()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(1650, t)
      osc.frequency.exponentialRampToValueAtTime(480, t + 0.025)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.75, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      osc.connect(g)
      osc.start(t)
      osc.stop(t + dur + 0.01)
      onceEnded(osc, onended)
      return { node: g, stop: (endTime: number) => osc.stop(endTime) }
    },
    { type: 'synth' },
  )

  for (const [name, f0, f1] of [
    ['lt', 135, 72],
    ['mt', 195, 110],
    ['ht', 270, 155],
  ] as const) {
    registerSound(
      name,
      (t: number, value: Record<string, number>, onended: () => void) => {
        const ctx = getAudioContext()
        const dur = Math.min(value.decay ?? 0.26, 0.8)
        const osc = ctx.createOscillator()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(f0, t)
        osc.frequency.exponentialRampToValueAtTime(f1, t + 0.14)
        const g = ctx.createGain()
        g.gain.setValueAtTime(0.0001, t)
        g.gain.linearRampToValueAtTime(0.85, t + 0.004)
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
        osc.connect(g)
        osc.start(t)
        osc.stop(t + dur + 0.01)
        onceEnded(osc, onended)
        return { node: g, stop: (endTime: number) => osc.stop(endTime) }
      },
      { type: 'synth' },
    )
  }

  registerSound(
    'cb',
    (t: number, value: Record<string, number>, onended: () => void) => {
      const ctx = getAudioContext()
      const dur = Math.min(value.decay ?? 0.22, 0.8)
      const out = ctx.createGain()
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.setValueAtTime(750, t)
      bp.Q.setValueAtTime(2.0, t)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.65, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      bp.connect(g)
      g.connect(out)
      const o1 = ctx.createOscillator()
      const o2 = ctx.createOscillator()
      o1.type = 'square'
      o2.type = 'square'
      o1.frequency.setValueAtTime(540, t)
      o2.frequency.setValueAtTime(800, t)
      o1.connect(bp)
      o2.connect(bp)
      o1.start(t)
      o2.start(t)
      o1.stop(t + dur + 0.01)
      o2.stop(t + dur + 0.01)
      onceEnded(o1, onended)
      return {
        node: out,
        stop: (endTime: number) => {
          o1.stop(endTime)
          o2.stop(endTime)
        },
      }
    },
    { type: 'synth' },
  )

  // --- Curated Melodic Instruments ---
  registerSound(
    'epiano',
    (t: number, value: Record<string, unknown>, onended: () => void) => {
      const ctx = getAudioContext()
      const freq = freqFromHap(value, 261.63)
      const dur = Math.min(Math.max(Number(value.duration ?? 0.5), 0.12), 2.5)
      const out = ctx.createGain()
      const car = ctx.createOscillator()
      const mod = ctx.createOscillator()
      const modGain = ctx.createGain()
      car.type = 'sine'
      mod.type = 'sine'
      car.frequency.setValueAtTime(freq, t)
      mod.frequency.setValueAtTime(freq * 2, t)
      modGain.gain.setValueAtTime(freq * 1.4, t)
      modGain.gain.exponentialRampToValueAtTime(Math.max(1, freq * 0.08), t + Math.min(0.35, dur))
      mod.connect(modGain)
      modGain.connect(car.frequency)

      const env = ctx.createGain()
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.85, t + 0.008)
      env.gain.exponentialRampToValueAtTime(0.28, t + Math.min(0.25, dur * 0.7))
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08)
      car.connect(env)
      env.connect(out)
      car.start(t)
      mod.start(t)
      car.stop(t + dur + 0.1)
      mod.stop(t + dur + 0.1)
      onceEnded(car, onended)
      return {
        node: out,
        stop: (endTime: number) => {
          car.stop(endTime)
          mod.stop(endTime)
        },
      }
    },
    { type: 'synth' },
  )

  registerSound(
    'pluck',
    (t: number, value: Record<string, unknown>, onended: () => void) => {
      const ctx = getAudioContext()
      const freq = freqFromHap(value, 440)
      const dur = Math.min(Math.max(Number(value.decay ?? 0.28), 0.08), 1.5)
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(freq, t)
      const flt = ctx.createBiquadFilter()
      flt.type = 'lowpass'
      flt.frequency.setValueAtTime(Math.min(7000, freq * 8), t)
      flt.frequency.exponentialRampToValueAtTime(Math.max(180, freq * 1.3), t + dur * 0.75)
      const env = ctx.createGain()
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.75, t + 0.004)
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      osc.connect(flt)
      flt.connect(env)
      osc.start(t)
      osc.stop(t + dur + 0.02)
      onceEnded(osc, onended)
      return { node: env, stop: (endTime: number) => osc.stop(endTime) }
    },
    { type: 'synth' },
  )

  registerSound(
    'bass',
    (t: number, value: Record<string, unknown>, onended: () => void) => {
      const ctx = getAudioContext()
      const freq = freqFromHap(value, 65.41)
      const dur = Math.min(Math.max(Number(value.duration ?? 0.45), 0.08), 2.0)
      const out = ctx.createGain()
      const saw = ctx.createOscillator()
      const sub = ctx.createOscillator()
      saw.type = 'sawtooth'
      sub.type = 'sine'
      saw.frequency.setValueAtTime(freq, t)
      sub.frequency.setValueAtTime(freq, t)
      const flt = ctx.createBiquadFilter()
      flt.type = 'lowpass'
      flt.frequency.setValueAtTime(Math.min(1800, freq * 7), t)
      flt.frequency.exponentialRampToValueAtTime(Math.max(140, freq * 2.2), t + Math.min(0.22, dur))
      flt.Q.setValueAtTime(2.2, t)
      const sg = ctx.createGain()
      sg.gain.setValueAtTime(0.55, t)
      const subG = ctx.createGain()
      subG.gain.setValueAtTime(0.65, t)
      saw.connect(flt)
      flt.connect(sg)
      sg.connect(out)
      sub.connect(subG)
      subG.connect(out)
      const env = ctx.createGain()
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.9, t + 0.006)
      env.gain.setValueAtTime(0.8, t + Math.max(0.02, dur - 0.04))
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.04)
      out.connect(env)
      saw.start(t)
      sub.start(t)
      saw.stop(t + dur + 0.06)
      sub.stop(t + dur + 0.06)
      onceEnded(saw, onended)
      return {
        node: env,
        stop: (endTime: number) => {
          saw.stop(endTime)
          sub.stop(endTime)
        },
      }
    },
    { type: 'synth' },
  )

  registerSound(
    'pad',
    (t: number, value: Record<string, unknown>, onended: () => void) => {
      const ctx = getAudioContext()
      const freq = freqFromHap(value, 220)
      const dur = Math.min(Math.max(Number(value.duration ?? 1.5), 0.2), 5.0)
      const flt = ctx.createBiquadFilter()
      flt.type = 'lowpass'
      flt.frequency.setValueAtTime(1400, t)
      const env = ctx.createGain()
      const atk = Math.min(0.22, dur * 0.35)
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.6, t + atk)
      env.gain.setValueAtTime(0.55, t + Math.max(atk, dur - 0.15))
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.25)
      flt.connect(env)
      const oscs = [-7, 0, 7].map((cents) => {
        const o = ctx.createOscillator()
        o.type = 'sawtooth'
        o.frequency.setValueAtTime(freq, t)
        o.detune.setValueAtTime(cents, t)
        o.connect(flt)
        o.start(t)
        o.stop(t + dur + 0.28)
        return o
      })
      onceEnded(oscs[0], onended)
      return {
        node: env,
        stop: (endTime: number) => {
          for (const o of oscs) o.stop(endTime)
        },
      }
    },
    { type: 'synth' },
  )
}

async function schedule(input: PatternInput) {
  const worker = new PatternWorker()
  const timeout = 4000
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<ReturnType<typeof expandStrudel>>((resolve, reject) => {
      timer = setTimeout(() => reject(Error('Strudel 模式展开超时')), timeout)
      worker.onmessage = ({ data }: MessageEvent) =>
        data.error ? reject(Error(data.error)) : resolve(data)
      worker.onerror = () => reject(Error('无法展开 Strudel 模式'))
      worker.postMessage(input)
    })
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
}

export interface RenderResult {
  ms: number
  scheduled: number
  sampleRate: number
  durationSec: number
  peak: number
  rms: number
  wav: Uint8Array
}

export async function renderStrudelOffline(opts: {
  code: string
  durationSec: number
  cps: number
  sampleRate?: number
}): Promise<RenderResult> {
  const t0 = performance.now()
  const sampleRate = opts.sampleRate ?? 22050
  const durationSec = opts.durationSec
  const { effectiveCps, events } = await schedule(opts)

  const totalSamples = Math.ceil(durationSec * sampleRate)
  resetGlobalEffects()
  setSuperdoughAudioController(null)
  const ctx = new OfflineAudioContext(2, totalSamples, sampleRate)
  installOfflineReverb(ctx)
  let rendered: AudioBuffer
  setAudioContext(ctx)
  try {
    registerSynthSounds()
    registerZZFXSounds()
    registerCuratedOfflineSounds()
    await initAudio({ maxPolyphony: 128 })

    for (const event of events)
      await superdough(event.value, event.time, event.duration, effectiveCps, event.cycle)

    rendered = await ctx.startRendering()
  } finally {
    setAudioContext(null)
    setSuperdoughAudioController(null)
    resetGlobalEffects()
  }
  const L = rendered.getChannelData(0)
  const R = rendered.getChannelData(1)
  const wav = encodeWavFromChannels(L, R, sampleRate)

  let peak = 0
  let sq = 0
  for (let i = 0; i < L.length; i++) {
    const al = Math.abs(L[i])
    const ar = Math.abs(R[i])
    if (al > peak) peak = al
    if (ar > peak) peak = ar
    sq += 0.5 * (L[i] * L[i] + R[i] * R[i])
  }
  return {
    ms: Math.round(performance.now() - t0),
    scheduled: events.length,
    sampleRate,
    durationSec,
    peak,
    rms: Math.sqrt(sq / Math.max(1, L.length)),
    wav,
  }
}
