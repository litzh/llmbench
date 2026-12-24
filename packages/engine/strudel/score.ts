export interface DecodedWav {
  sampleRate: number
  channels: number
  frames: number
  left: Float64Array
  right: Float64Array
}

export interface AudioStats {
  durationSec: number
  sampleRate: number
  peak: number
  rms: number
  peakDb: number
  rmsDb: number
  clipping: boolean
  silent: boolean
}

export interface AcousticScore {
  total: number
  pitch: number
  rhythm: number
  timbre: number
  balance: number
  lagMs: number
  dbDiff: number
}

export function encodeWavFromChannels(
  left: ArrayLike<number>,
  right: ArrayLike<number>,
  sampleRate: number,
): Uint8Array {
  const length = Math.min(left.length, right.length)
  const numChannels = 2
  const blockAlign = numChannels * 2
  const dataSize = length * blockAlign
  const buf = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buf)
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, dataSize, true)
  let offset = 44
  for (let i = 0; i < length; i++) {
    const sl = Math.max(-1, Math.min(1, left[i]))
    const sr = Math.max(-1, Math.min(1, right[i]))
    view.setInt16(offset, sl < 0 ? sl * 0x8000 : sl * 0x7fff, true)
    view.setInt16(offset + 2, sr < 0 ? sr * 0x8000 : sr * 0x7fff, true)
    offset += 4
  }
  return new Uint8Array(buf)
}

export function parseWav(buf: Uint8Array): DecodedWav {
  if (buf.byteLength < 44) throw new Error('WAV 文件过短')
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const ascii = (start: number, len: number) =>
    String.fromCharCode(...buf.subarray(start, start + len))
  if (ascii(0, 4) !== 'RIFF' || ascii(8, 4) !== 'WAVE') throw new Error('无效的 WAV 文件头')
  const channels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  const bitsPerSample = view.getUint16(34, true)
  if (bitsPerSample !== 16) throw new Error('仅支持 16-bit PCM WAV')
  let offset = 12
  while (offset + 8 <= buf.byteLength) {
    const id = ascii(offset, 4)
    const size = view.getUint32(offset + 4, true)
    if (id === 'data') {
      const frames = Math.floor(Math.min(size, buf.byteLength - offset - 8) / (channels * 2))
      const left = new Float64Array(frames)
      const right = new Float64Array(frames)
      let p = offset + 8
      for (let i = 0; i < frames; i++) {
        const l = view.getInt16(p, true) / 32768
        const r = channels > 1 ? view.getInt16(p + 2, true) / 32768 : l
        left[i] = l
        right[i] = r
        p += channels * 2
      }
      return { sampleRate, channels, frames, left, right }
    }
    offset += 8 + size + (size % 2)
  }
  throw new Error('WAV 文件缺少 data 块')
}

export function audioStats(wav: DecodedWav): AudioStats {
  let peak = 0
  let sq = 0
  for (let i = 0; i < wav.frames; i++) {
    const al = Math.abs(wav.left[i])
    const ar = Math.abs(wav.right[i])
    if (al > peak) peak = al
    if (ar > peak) peak = ar
    sq += 0.5 * (wav.left[i] * wav.left[i] + wav.right[i] * wav.right[i])
  }
  const rmsVal = Math.sqrt(sq / Math.max(1, wav.frames))
  const toDb = (x: number) => (x > 1e-9 ? Number((20 * Math.log10(x)).toFixed(1)) : -100)
  return {
    durationSec: Number((wav.frames / Math.max(1, wav.sampleRate)).toFixed(2)),
    sampleRate: wav.sampleRate,
    peak: Number(peak.toFixed(4)),
    rms: Number(rmsVal.toFixed(4)),
    peakDb: toDb(peak),
    rmsDb: toDb(rmsVal),
    clipping: peak >= 0.999,
    silent: rmsVal < 1e-4,
  }
}

export function waveformPeaks(wav: DecodedWav, bins = 96): number[] {
  const step = Math.max(1, Math.floor(wav.frames / bins))
  const out: number[] = []
  for (let i = 0; i < bins; i++) {
    const start = i * step
    const end = Math.min(wav.frames, start + step)
    let peak = 0
    for (let j = start; j < end; j++) {
      const a = 0.5 * (Math.abs(wav.left[j]) + Math.abs(wav.right[j]))
      if (a > peak) peak = a
    }
    out.push(Number(peak.toFixed(3)))
  }
  return out
}

function fftRadix2(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const angle = (-2 * Math.PI) / len
    const wRe = Math.cos(angle)
    const wIm = Math.sin(angle)
    for (let i = 0; i < n; i += len) {
      let curRe = 1
      let curIm = 0
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j]
        const uIm = im[i + j]
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe
        re[i + j] = uRe + vRe
        im[i + j] = uIm + vIm
        re[i + j + half] = uRe - vRe
        im[i + j + half] = uIm - vIm
        const nextRe = curRe * wRe - curIm * wIm
        curIm = curRe * wIm + curIm * wRe
        curRe = nextRe
      }
    }
  }
}

function hannWindow(n: number) {
  const w = new Float64Array(n)
  for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)))
  return w
}

function stftMag(signal: Float64Array, fftSize: number, hop: number) {
  const win = hannWindow(fftSize)
  const bins = fftSize / 2 + 1
  const frames = Math.max(1, Math.floor((signal.length - fftSize) / hop) + 1)
  const mags: Float64Array[] = new Array(frames)
  const re = new Float64Array(fftSize)
  const im = new Float64Array(fftSize)
  for (let f = 0; f < frames; f++) {
    const start = f * hop
    re.fill(0)
    im.fill(0)
    for (let i = 0; i < fftSize && start + i < signal.length; i++) {
      re[i] = signal[start + i] * win[i]
    }
    fftRadix2(re, im)
    const m = new Float64Array(bins)
    for (let b = 0; b < bins; b++) m[b] = Math.hypot(re[b], im[b])
    mags[f] = m
  }
  return mags
}

const hzToMel = (hz: number) => 2595 * Math.log10(1 + hz / 700)
const melToHz = (m: number) => 700 * (10 ** (m / 2595) - 1)

function buildMelBank(sampleRate: number, fftSize: number, nMels = 40, fMin = 40) {
  const bins = fftSize / 2 + 1
  const melMin = hzToMel(fMin)
  const melMax = hzToMel(sampleRate / 2)
  const pts = Array.from({ length: nMels + 2 }, (_, i) =>
    Math.floor(((fftSize + 1) * melToHz(melMin + (i / (nMels + 1)) * (melMax - melMin))) / sampleRate),
  )
  return Array.from({ length: nMels }, (_, m) => {
    const w = new Float64Array(bins)
    const left = pts[m]
    const center = pts[m + 1]
    const right = pts[m + 2]
    for (let b = left; b < center; b++)
      if (b >= 0 && b < bins) w[b] = (b - left) / Math.max(1, center - left)
    for (let b = center; b <= right; b++)
      if (b >= 0 && b < bins) w[b] = (right - b) / Math.max(1, right - center)
    return w
  })
}

function computeMelAndDelta(mags: Float64Array[], bank: Float64Array[]) {
  const mel = mags.map((m) => {
    const v = new Float64Array(bank.length)
    for (let k = 0; k < bank.length; k++) {
      let s = 0
      const fk = bank[k]
      for (let b = 0; b < m.length; b++) s += m[b] * m[b] * fk[b]
      v[k] = Math.log1p(s * 10)
    }
    return v
  })
  const delta = mel.map((v, i) => {
    const prev = mel[Math.max(0, i - 1)]
    const d = new Float64Array(v.length)
    for (let k = 0; k < v.length; k++) d[k] = v[k] - prev[k]
    return d
  })
  return { mel, delta }
}

// Centered 12-semitone chroma: subtracting mean eliminates uniform white-noise baseline (~0.47 -> 0.0)
function computeCenteredChroma(mags: Float64Array[], sampleRate: number, fftSize: number) {
  const bins = fftSize / 2 + 1
  const binPc = new Int8Array(bins).fill(-1)
  for (let b = 1; b < bins; b++) {
    const hz = (b * sampleRate) / fftSize
    if (hz < 55 || hz > 2400) continue
    const midi = Math.round(69 + 12 * Math.log2(hz / 440))
    binPc[b] = ((midi % 12) + 12) % 12
  }
  return mags.map((m) => {
    const c = new Float64Array(12)
    for (let b = 1; b < bins; b++) {
      const pc = binPc[b]
      if (pc >= 0) c[pc] += m[b] * m[b]
    }
    let sum = 0
    for (let i = 0; i < 12; i++) sum += c[i]
    if (sum < 1e-8) return c
    // Normalize to unit L1 distribution, then center around 1/12 so flat spectra map to 0 vector.
    const mean = 1 / 12
    let norm = 0
    for (let i = 0; i < 12; i++) {
      c[i] = c[i] / sum - mean
      norm += c[i] * c[i]
    }
    // Subtract expected random-noise variance (~0.10) so flat/white noise maps to ~0 while real notes stay 1.0.
    const contrast = Math.min(1, Math.max(0, (Math.sqrt(norm) - 0.11) / 0.18))
    const inv = norm > 1e-10 ? contrast / Math.sqrt(norm) : 0
    for (let i = 0; i < 12; i++) c[i] *= inv
    return c
  })
}

function computeBandOnsetsAndBalance(mags: Float64Array[], sampleRate: number, fftSize: number) {
  const bins = fftSize / 2 + 1
  const lowEnd = Math.floor((200 * fftSize) / sampleRate)
  const midEnd = Math.floor((2500 * fftSize) / sampleRate)
  const n = mags.length
  const onsetLow = new Float64Array(n)
  const onsetMid = new Float64Array(n)
  const onsetHigh = new Float64Array(n)
  const balLow = new Float64Array(n)
  const balMid = new Float64Array(n)
  const balHigh = new Float64Array(n)

  for (let f = 0; f < n; f++) {
    const cur = mags[f]
    const prev = f > 0 ? mags[f - 1] : null
    let el = 0
    let em = 0
    let eh = 0
    let fl = 0
    let fm = 0
    let fh = 0
    for (let b = 1; b < bins; b++) {
      const e = cur[b] * cur[b]
      const diff = prev ? Math.max(0, Math.log1p(cur[b]) - Math.log1p(prev[b])) : 0
      if (b < lowEnd) {
        el += e
        fl += diff
      } else if (b < midEnd) {
        em += e
        fm += diff
      } else {
        eh += e
        fh += diff
      }
    }
    onsetLow[f] = fl
    onsetMid[f] = fm
    onsetHigh[f] = fh
    const tot = el + em + eh + 1e-12
    balLow[f] = el / tot
    balMid[f] = em / tot
    balHigh[f] = eh / tot
  }
  return { onsets: [onsetLow, onsetMid, onsetHigh], balance: [balLow, balMid, balHigh] }
}

function pearson(a: Float64Array, b: Float64Array) {
  const n = Math.min(a.length, b.length)
  let ma = 0
  let mb = 0
  for (let i = 0; i < n; i++) {
    ma += a[i]
    mb += b[i]
  }
  ma /= n
  mb /= n
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma
    const xb = b[i] - mb
    num += xa * xb
    da += xa * xa
    db += xb * xb
  }
  if (da < 1e-12 || db < 1e-12) return 0
  return Math.max(0, num / Math.sqrt(da * db))
}

function cosineFrames(A: Float64Array[], B: Float64Array[]) {
  const n = Math.min(A.length, B.length)
  let sum = 0
  let active = 0
  for (let i = 0; i < n; i++) {
    const a = A[i]
    const b = B[i]
    let dot = 0
    let na = 0
    let nb = 0
    for (let k = 0; k < a.length; k++) {
      dot += a[k] * b[k]
      na += a[k] * a[k]
      nb += b[k] * b[k]
    }
    if (na < 1e-8 && nb < 1e-8) continue
    active++
    if (na < 1e-8 || nb < 1e-8) continue
    sum += Math.max(0, dot / Math.sqrt(na * nb))
  }
  return active > 0 ? sum / active : 0
}

function centeredChromaSim(A: Float64Array[], B: Float64Array[]) {
  const n = Math.min(A.length, B.length)
  let num = 0
  let den = 0
  for (let i = 0; i < n; i++) {
    const a = A[i]
    const b = B[i]
    let dot = 0
    let na = 0
    let nb = 0
    for (let k = 0; k < 12; k++) {
      dot += a[k] * b[k]
      na += a[k] * a[k]
      nb += b[k] * b[k]
    }
    const weight = Math.max(na, nb)
    if (weight < 1e-6) continue
    num += Math.max(0, dot)
    den += weight
  }
  return den > 0 ? num / den : 0
}

function l1ExpSimilarity(A: Float64Array[], B: Float64Array[], scale: number) {
  const n = Math.min(A.length, B.length)
  let err = 0
  let count = 0
  for (let i = 0; i < n; i++) {
    const a = A[i]
    const b = B[i]
    for (let k = 0; k < a.length; k++) {
      err += Math.abs(a[k] - b[k])
      count++
    }
  }
  return Math.exp(-err / Math.max(1, count) / scale)
}

function rms(x: Float64Array) {
  let s = 0
  for (let i = 0; i < x.length; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, x.length))
}

function normalizePair(left: Float64Array, right: Float64Array) {
  const mono = new Float64Array(left.length)
  for (let i = 0; i < left.length; i++) mono[i] = 0.5 * (left[i] + right[i])
  const r = rms(mono)
  const scale = r > 1e-6 ? 0.15 / r : 0
  const nMono = new Float64Array(left.length)
  const nDiff = new Float64Array(left.length)
  for (let i = 0; i < left.length; i++) {
    nMono[i] = mono[i] * scale
    nDiff[i] = (left[i] - right[i]) * scale
  }
  return { mono: nMono, diff: nDiff, rawRms: r }
}

function shiftSignal(arr: Float64Array, lag: number) {
  if (lag === 0) return arr
  const out = new Float64Array(arr.length)
  for (let i = 0; i < arr.length; i++) {
    const j = i + lag
    if (j >= 0 && j < arr.length) out[i] = arr[j]
  }
  return out
}

export function scoreAudio(targetWavBuf: Uint8Array, candWavBuf: Uint8Array): AcousticScore {
  const T = parseWav(targetWavBuf)
  const C = parseWav(candWavBuf)
  if (T.sampleRate !== C.sampleRate) throw new Error('采样率不一致')
  const sr = T.sampleRate
  const len = Math.min(T.frames, C.frames)
  const tNorm = normalizePair(T.left.subarray(0, len), T.right.subarray(0, len))
  const cNorm = normalizePair(C.left.subarray(0, len), C.right.subarray(0, len))

  if (cNorm.rawRms < 1e-4) {
    return { total: 0, pitch: 0, rhythm: 0, timbre: 0, balance: 0, lagMs: 0, dbDiff: 100 }
  }

  // +-28ms coarse alignment using 4ms energy envelope
  const envStep = Math.floor(sr * 0.004)
  const envLen = Math.floor(len / envStep)
  const env = (sig: Float64Array) => {
    const e = new Float64Array(envLen)
    for (let i = 0; i < envLen; i++) {
      let s = 0
      for (let j = 0; j < envStep; j++) s += sig[i * envStep + j] ** 2
      e[i] = Math.sqrt(s / envStep)
    }
    return e
  }
  const eT = env(tNorm.mono)
  const eC = env(cNorm.mono)
  const maxLagSteps = 7
  let bestLag = 0
  let bestCorr = -1
  for (let lag = -maxLagSteps; lag <= maxLagSteps; lag++) {
    let dot = 0
    for (let i = maxLagSteps; i < envLen - maxLagSteps; i++) dot += eT[i] * eC[i + lag]
    if (dot > bestCorr) {
      bestCorr = dot
      bestLag = lag
    }
  }
  const lagSamples = bestLag * envStep
  const cMono = shiftSignal(cNorm.mono, lagSamples)
  const cDiff = shiftSignal(cNorm.diff, lagSamples)

  const hop1 = 256
  const fft1 = 1024
  const hop2 = 512
  const fft2 = 2048
  const tMag1 = stftMag(tNorm.mono, fft1, hop1)
  const cMag1 = stftMag(cMono, fft1, hop1)
  const tMag2 = stftMag(tNorm.mono, fft2, hop2)
  const cMag2 = stftMag(cMono, fft2, hop2)

  // 1. Pitch / Centered Chroma (30%)
  const tChroma = computeCenteredChroma(tMag2, sr, fft2)
  const cChroma = computeCenteredChroma(cMag2, sr, fft2)
  const pitch = centeredChromaSim(tChroma, cChroma)

  // 2. Rhythm / 3-band Onset Flux Correlation (25%)
  const tOb = computeBandOnsetsAndBalance(tMag1, sr, fft1)
  const cOb = computeBandOnsetsAndBalance(cMag1, sr, fft1)
  const rhythm =
    (pearson(tOb.onsets[0], cOb.onsets[0]) +
      pearson(tOb.onsets[1], cOb.onsets[1]) +
      pearson(tOb.onsets[2], cOb.onsets[2])) /
    3

  // 3. Timbre / Multi-Res Log-Mel + Delta (30%)
  const bank1 = buildMelBank(sr, fft1, 40)
  const bank2 = buildMelBank(sr, fft2, 40)
  const tMel1 = computeMelAndDelta(tMag1, bank1)
  const cMel1 = computeMelAndDelta(cMag1, bank1)
  const tMel2 = computeMelAndDelta(tMag2, bank2)
  const cMel2 = computeMelAndDelta(cMag2, bank2)
  const melSim =
    0.5 * l1ExpSimilarity(tMel1.mel, cMel1.mel, 0.7) +
    0.5 * l1ExpSimilarity(tMel2.mel, cMel2.mel, 0.7)
  const deltaSim =
    0.5 * cosineFrames(tMel1.delta, cMel1.delta) +
    0.5 * cosineFrames(tMel2.delta, cMel2.delta)
  const timbre = 0.5 * melSim + 0.5 * deltaSim

  // 4. Band Balance & Stereo Width (15%) — trajectory correlation + L1 + loudness + stereo
  const bandTraj =
    (pearson(tOb.balance[0], cOb.balance[0]) +
      pearson(tOb.balance[1], cOb.balance[1]) +
      pearson(tOb.balance[2], cOb.balance[2])) /
    3
  const bandAbs =
    (l1ExpSimilarity([tOb.balance[0]], [cOb.balance[0]], 0.16) +
      l1ExpSimilarity([tOb.balance[1]], [cOb.balance[1]], 0.16) +
      l1ExpSimilarity([tOb.balance[2]], [cOb.balance[2]], 0.16)) /
    3
  const dbDiff = Math.abs(20 * Math.log10((cNorm.rawRms + 1e-9) / (tNorm.rawRms + 1e-9)))
  const loudFactor = dbDiff <= 3 ? 1 : Math.exp(-(dbDiff - 3) / 10)
  const tStereo = rms(tNorm.diff)
  const cStereo = rms(cDiff)
  const stereoSim =
    tStereo < 0.01 && cStereo < 0.01 ? 1 : Math.exp(-Math.abs(tStereo - cStereo) / 0.08)
  const balance = 0.45 * bandTraj + 0.25 * bandAbs + 0.15 * loudFactor + 0.15 * stereoSim

  const raw = 0.3 * pitch + 0.25 * rhythm + 0.3 * timbre + 0.15 * balance
  const pct = (x: number) => Number((Math.max(0, Math.min(1, x)) * 100).toFixed(1))
  return {
    total: pct(raw),
    pitch: pct(pitch),
    rhythm: pct(rhythm),
    timbre: pct(timbre),
    balance: pct(balance),
    lagMs: Math.round((lagSamples / sr) * 1000),
    dbDiff: Number(dbDiff.toFixed(1)),
  }
}
