import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STRUDEL_SAMPLE_RATE } from '@llmbench/engine/strudel/dsl'
import { audioStats, parseWav, type AudioStats } from '@llmbench/engine/strudel/score'
import { repository } from './paths.ts'

const bundleDir = join(repository.generated, 'strudel-harness')
const bundlePath = join(bundleDir, 'harness.js')

let buildPromise: Promise<string> | null = null

async function ensureHarnessBundle() {
  const harnessEntry = fileURLToPath(import.meta.resolve('@llmbench/engine/strudel/harness-entry'))
  const sourcePaths = [
    import.meta.filename,
    harnessEntry,
    fileURLToPath(import.meta.resolve('@llmbench/common')),
    fileURLToPath(import.meta.resolve('@llmbench/engine/strudel/pattern.worker')),
    fileURLToPath(import.meta.resolve('@llmbench/engine/strudel/pattern')),
    fileURLToPath(import.meta.resolve('@llmbench/engine/strudel/dsl')),
    fileURLToPath(import.meta.resolve('@llmbench/engine/strudel/expression')),
    fileURLToPath(import.meta.resolve('@llmbench/engine/strudel/browser-engine')),
    fileURLToPath(import.meta.resolve('@llmbench/engine/strudel/score')),
  ]
  const newestSource = Math.max(...sourcePaths.map((p) => statSync(p).mtimeMs))
  if (existsSync(bundlePath) && statSync(bundlePath).mtimeMs >= newestSource) {
    return readFileSync(bundlePath, 'utf8')
  }
  if (!buildPromise) {
    buildPromise = (async () => {
      mkdirSync(bundleDir, { recursive: true })
      const { build } = await import('vite')
      await build({
        root: repository.root,
        configFile: false,
        publicDir: false,
        logLevel: 'silent',
        build: {
          outDir: bundleDir,
          emptyOutDir: true,
          minify: false,
          lib: {
            entry: harnessEntry,
            formats: ['es'],
            fileName: () => 'harness.js',
          },
        },
      })
      return readFileSync(bundlePath, 'utf8')
    })().finally(() => {
      buildPromise = null
    })
  }
  return buildPromise
}

export function findChromeExecutable() {
  if (process.env.CHROMIUM_BIN && existsSync(process.env.CHROMIUM_BIN))
    return process.env.CHROMIUM_BIN
  for (const candidate of [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

export interface StrudelRenderOutput {
  ms: number
  scheduled: number
  wav: Buffer
  stats: AudioStats
}

export interface StrudelRenderer {
  render: (opts: {
    code: string
    durationSec: number
    cps: number
    sampleRate?: number
    timeoutMs?: number
  }) => Promise<StrudelRenderOutput>
  close: () => Promise<void>
}

export async function createStrudelRenderer(): Promise<StrudelRenderer> {
  const bundle = await ensureHarnessBundle()
  const html =
    '<!doctype html><meta charset="utf-8"><script>window.process={env:{}};</script><script type="module" src="/harness.js"></script>'
  const origin = 'https://strudel.invalid'
  const { chromium } = await import('playwright')
  const executablePath = findChromeExecutable()
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    chromiumSandbox: true,
    args: ['--autoplay-policy=no-user-gesture-required'],
  })

  return {
    async render(opts) {
      const page = await browser.newPage({ serviceWorkers: 'block' })
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await page.route('**/*', (route) => {
          const url = route.request().url()
          if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: html })
          if (url === origin + '/harness.js')
            return route.fulfill({ contentType: 'application/javascript', body: bundle })
          return route.abort()
        })
        const timeout = opts.timeoutMs ?? 15000
        const render = async () => {
          await page.goto(origin + '/', { timeout })
          await page.waitForFunction(() => window.__ready === true, null, { timeout })
          return page.evaluate((arg) => window.__renderStrudel!(arg), {
            code: opts.code,
            durationSec: opts.durationSec,
            cps: opts.cps,
            sampleRate: opts.sampleRate ?? STRUDEL_SAMPLE_RATE,
          })
        }
        const res = await Promise.race([
          render(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(Error('Strudel 渲染超时')), timeout)
          }),
        ])
        const wav = Buffer.from(res.wavBase64, 'base64')
        const stats = audioStats(parseWav(wav))
        return { ms: res.ms, scheduled: res.scheduled, wav, stats }
      } finally {
        clearTimeout(timer)
        await page.close()
      }
    },
    async close() {
      await browser.close()
    },
  }
}
