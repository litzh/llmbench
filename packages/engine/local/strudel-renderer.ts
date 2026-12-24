import { createServer } from 'node:http'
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

function findChromeExecutable() {
  if (process.env.CHROMIUM_BIN && existsSync(process.env.CHROMIUM_BIN)) return process.env.CHROMIUM_BIN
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
  const server = createServer((req, res) => {
    if (req.url === '/harness.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
      res.end(bundle)
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(html)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const addr = server.address()
  if (!addr || typeof addr === 'string') {
    server.close()
    throw new Error('Strudel 离线渲染服务启动失败')
  }
  const origin = `http://127.0.0.1:${addr.port}`

  const req = createRequire(join(repoRoot, 'site/package.json'))
  const { chromium } = req('playwright') as {
    chromium: {
      launch: (opts: Record<string, unknown>) => Promise<{
        newPage: () => Promise<{
          route: (p: string, fn: (r: { request: () => { url: () => string }; continue: () => Promise<void>; abort: () => Promise<void> }) => Promise<void>) => Promise<void>
          goto: (u: string, opts?: Record<string, unknown>) => Promise<unknown>
          waitForFunction: (fn: () => unknown, arg: unknown, opts?: Record<string, unknown>) => Promise<unknown>
          evaluate: <T, A>(fn: (a: A) => T | Promise<T>, arg: A) => Promise<T>
          close: () => Promise<void>
        }>
        close: () => Promise<void>
      }>
    }
  }
  const executablePath = findChromeExecutable()
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  })

  return {
    async render(opts) {
      const page = await browser.newPage()
      await page.route('**/*', (route) => {
        if (route.request().url().startsWith(origin)) return route.continue()
        return route.abort()
      })
      try {
        await page.goto(origin + '/', { timeout: opts.timeoutMs ?? 15000 })
        await page.waitForFunction(() => (window as { __ready?: boolean }).__ready === true, null, {
          timeout: opts.timeoutMs ?? 15000,
        })
        const res = await page.evaluate(
          (arg) =>
            (
              window as unknown as {
                __renderStrudel: (a: typeof arg) => Promise<{
                  ms: number
                  scheduled: number
                  wavBase64: string
                }>
              }
            ).__renderStrudel(arg),
          {
            code: opts.code,
            durationSec: opts.durationSec,
            cps: opts.cps,
            sampleRate: opts.sampleRate ?? STRUDEL_SAMPLE_RATE,
          },
        )
        const wav = Buffer.from(res.wavBase64, 'base64')
        const stats = audioStats(parseWav(wav))
        return { ms: res.ms, scheduled: res.scheduled, wav, stats }
      } finally {
        await page.close()
      }
    },
    async close() {
      await browser.close()
      server.close()
    },
  }
}
