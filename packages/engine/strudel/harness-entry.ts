import { renderStrudelOffline } from './browser-engine.ts'

declare global {
  interface Window {
    __ready?: boolean
    __renderStrudel?: (opts: {
      code: string
      durationSec: number
      cps: number
      sampleRate?: number
    }) => Promise<{
      ms: number
      scheduled: number
      sampleRate: number
      durationSec: number
      peak: number
      rms: number
      wavBase64: string
    }>
  }
}

window.__renderStrudel = async (opts) => {
  const res = await renderStrudelOffline(opts)
  let bin = ''
  for (let i = 0; i < res.wav.length; i += 8192) {
    bin += String.fromCharCode(...res.wav.subarray(i, i + 8192))
  }
  return {
    ms: res.ms,
    scheduled: res.scheduled,
    sampleRate: res.sampleRate,
    durationSec: res.durationSec,
    peak: res.peak,
    rms: res.rms,
    wavBase64: btoa(bin),
  }
}

window.__ready = true
