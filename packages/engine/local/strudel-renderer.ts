import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STRUDEL_SAMPLE_RATE } from '../strudel/dsl.ts'
import { audioStats, parseWav, type AudioStats } from '../strudel/score.ts'

const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)))
const harnessEntry = fileURLToPath(new URL('../strudel/harness-entry.ts', import.meta.url))
const bundleDir = join(repoRoot, '.generated', 'strudel-harness')
const bundlePath = join(bundleDir, 'harness.js')

let buildPromise: Promise<string> | null = null

async function ensureHarnessBundle() {
  const sourcePaths = [
    harnessEntry,
    fileURLToPath(import.meta.resolve('@llmbench/common')),
    ...['pattern.worker', 'pattern', 'dsl', 'expression'].map((name) =>
      fileURLToPath(new URL('../strudel/' + name + '.ts', import.meta.url)),
    ),
    fileURLToPath(new URL('../strudel/browser-engine.ts', import.meta.url)),
    fileURLToPath(new URL('../strudel/score.ts', import.meta.url)),
  ]
  const newestSource = Math.max(...sourcePaths.map((p) => statSync(p).mtimeMs))
  if (existsSync(bundlePath) && statSync(bundlePath).mtimeMs >= newestSource) {
    return readFileSync(bundlePath, 'utf8')
  }
  if (!buildPromise) {
    buildPromise = (async () => {
      mkdirSync(bundleDir, { recursive: true })
      const req = createRequire(join(repoRoot, 'site/package.json'))
      const { build } = req('vite') as { build: (cfg: unknown) => Promise<unknown> }
      await build({
        root: repoRoot,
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
  const req = createRequire(join(repoRoot, 'site/package.json'))
  const { chromium } = req('playwright') as typeof import('playwright')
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
