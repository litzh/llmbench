import { isUtf8 } from 'node:buffer'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { Problem, type Context, type Project } from './types.ts'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const maxHtmlBytes = 3 * 1024 * 1024

function htmlBenchmarks(root = repoRoot) {
  const dir = join(root, 'content/benchmarks')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((id) => !id.startsWith('.') && existsSync(join(dir, id, 'benchmark.yaml')))
    .sort()
    .flatMap((id) => {
      const spec = parse(readFileSync(join(dir, id, 'benchmark.yaml'), 'utf8')) as {
        title: string
        scoring: string
        output?: string
      }
      return spec.scoring === 'manual' && spec.output === 'html' ? [{ id, title: spec.title }] : []
    })
}

function validateHtml(data: Buffer) {
  if (!data.length) throw new Problem('HTML 文件不能为空')
  if (data.length > maxHtmlBytes) throw new Problem('HTML 作品不能超过 3 MiB', 413)
  if (!isUtf8(data)) throw new Problem('HTML 作品必须为 UTF-8 文本')
  const text = data.toString('utf8')
  if (!/<html|<body|<canvas|<svg|<script|<!doctype/i.test(text))
    throw new Problem('未检测到有效的 HTML 结构')
  return text
}

function benchDir(ctx: Context, root = repoRoot) {
  const id = ctx.option || htmlBenchmarks(root)[0]?.id || 'cast-infinity'
  return { id, dir: join(root, 'content/benchmarks', id) }
}

// Resolve from the declaring npm workspace, including dependencies hoisted to the repo root.
const siteRequire = createRequire(new URL('../../../site/package.json', import.meta.url))
const artifactUrl = 'https://artifact.invalid/'
// Keep the same script and resource policy as the public sandbox in Works.tsx.
const sandboxPolicy =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; worker-src 'none'"

export type HtmlRuntimeReport = {
  status: 'completed' | 'failed' | 'skipped'
  captured: boolean
  engine: string
  consoleErrors: string[]
  pageErrors: string[]
  screenshots: string[]
  note?: string
}

export async function inspectHtmlRuntime(
  htmlPath: string,
  outDir: string,
): Promise<HtmlRuntimeReport> {
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  const report: HtmlRuntimeReport = {
    status: 'failed',
    captured: false,
    engine: 'playwright',
    consoleErrors: [],
    pageErrors: [],
    screenshots: [],
  }
  let phase = '读取作品'
  try {
    const html = validateHtml(readFileSync(htmlPath))
    phase = '加载 Playwright'
    const { chromium } = siteRequire('@playwright/test') as typeof import('@playwright/test')
    phase = '启动 Chromium'
    const browser = await chromium
      .launch({ headless: true, chromiumSandbox: true, executablePath: process.env.CHROMIUM_BIN })
      .catch((error) => {
        if (process.env.CHROMIUM_BIN || !/executable doesn't exist/i.test(String(error)))
          throw error
        return chromium.launch({ headless: true, chromiumSandbox: true, channel: 'chrome' })
      })
    try {
      phase = '加载作品'
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        serviceWorkers: 'block',
        acceptDownloads: false,
        offline: true,
      })
      const page = await context.newPage()
      page.setDefaultTimeout(15000)
      // Supply the document once without opening file:// or exposing a local server.
      let served = false
      await context.route('**/*', (route) => {
        const request = route.request()
        if (served || request.url() !== artifactUrl || !request.isNavigationRequest())
          return route.abort()
        served = true
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          headers: { 'Content-Security-Policy': sandboxPolicy },
          body: html,
        })
      })
      page.on('console', (msg) => {
        if (msg.type() === 'error' && report.consoleErrors.length < 50)
          report.consoleErrors.push(msg.text().slice(0, 500))
      })
      page.on('pageerror', (err) => {
        if (report.pageErrors.length < 50)
          report.pageErrors.push(String(err.message || err).slice(0, 500))
      })
      await page.goto(artifactUrl, { waitUntil: 'load' })
      phase = '采集截图'
      await page.waitForTimeout(800)
      const shot1 = 'screenshot-initial.png'
      await page.screenshot({ path: join(outDir, shot1), fullPage: false })
      report.screenshots.push(shot1)

      // Try mild drag interaction in center to capture an alternate angle for 3D works
      await page.mouse.move(640, 400)
      await page.mouse.down()
      await page.mouse.move(780, 340, { steps: 8 })
      await page.mouse.up()
      await page.waitForTimeout(400)
      const shot2 = 'screenshot-dragged.png'
      await page.screenshot({ path: join(outDir, shot2), fullPage: false })
      report.screenshots.push(shot2)
    } finally {
      await browser.close()
    }
    report.status = 'completed'
    report.captured = true
  } catch (e) {
    if (phase === '加载 Playwright' && (e as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND') {
      report.status = 'skipped'
      report.note = '未安装 Playwright，跳过取证。请组织者安装项目开发依赖。'
    } else if (
      phase === '启动 Chromium' &&
      !process.env.CHROMIUM_BIN &&
      /executable doesn't exist|distribution .* is not found/i.test(String(e))
    ) {
      report.status = 'skipped'
      report.note = '未安装 Chromium，跳过取证。请组织者运行 npx playwright install chromium。'
    } else {
      // Browser launch errors can include paths and environment details in their traces.
      report.note = phase + '失败，请组织者检查作品或浏览器环境后重试。'
    }
  }
  writeFileSync(join(outDir, 'runtime-report.json'), JSON.stringify(report, null, 2) + '\n', {
    mode: 0o600,
  })
  return report
}

export function createHtmlProject(root = repoRoot): Project {
  return {
    id: 'html',
    title: 'HTML 交互作品',
    filename: 'artifact.html',
    get options() {
      return htmlBenchmarks(root)
    },
    task(ctx) {
      const { id, dir } = benchDir(ctx, root)
      const hasImages = existsSync(join(dir, 'images'))
      return `# HTML 交互作品提交（${id}）

请按题面要求在单个自包含 HTML 文件（不超过 3 MiB，离线可运行）中实现作品，并上传为 \`artifact.html\`。

\`\`\`sh
curl -fsS "$BASE/prompt" -o prompt.md
${hasImages ? '# 如有参考图，可通过 /images 查看文件名并用 /images/<文件名> 下载\ncurl -fsS "$BASE/images"\n' : ''}curl -sS --data-binary @artifact.html "$BASE/check"
curl -sS --data-binary @artifact.html "$BASE/test"
\`\`\`

\`/test\` 通过后调用 \`POST /submit\` 冻结最终作品。冻结后可由组织者触发无头浏览器运行态取证与 AI 盲评裁判。`
    },
    status(ctx) {
      const { id, dir } = benchDir(ctx, root)
      const imgDir = join(dir, 'images')
      const images = existsSync(imgDir)
        ? readdirSync(imgDir)
            .filter((f) => f.endsWith('.png'))
            .sort()
        : []
      return { benchmark: id, maxBytes: maxHtmlBytes, images }
    },
    async route(ctx, method, path) {
      if (method !== 'GET') return
      const { dir } = benchDir(ctx, root)
      if (path === '/prompt') {
        const p = join(dir, 'prompt.md')
        if (!existsSync(p)) throw new Problem('找不到题面', 404)
        return { body: readFileSync(p, 'utf8'), type: 'text/markdown; charset=utf-8' }
      }
      const imgDir = join(dir, 'images')
      if (path === '/images') {
        const files = existsSync(imgDir)
          ? readdirSync(imgDir)
              .filter((f) => f.endsWith('.png'))
              .sort()
          : []
        return { body: files }
      }
      const m = path.match(/^\/images\/([a-z0-9-]+\.png)$/)
      if (m) {
        const target = join(imgDir, m[1])
        if (!existsSync(target)) throw new Problem('找不到参考图', 404)
        return { body: readFileSync(target), type: 'image/png' }
      }
    },
    async check(_ctx, data) {
      validateHtml(data)
      return {
        valid: true,
        bytes: data.length,
        message: 'HTML 作品大小与基本结构校验通过。',
      }
    },
    async test(ctx, data) {
      validateHtml(data)
      ctx.progress(1, 1, '已通过格式校验')
      const kb = (data.length / 1024).toFixed(1)
      return {
        summary: `单文件 HTML（${kb} KiB）`,
        eligible: true,
        details: { bytes: data.length },
        rows: [{ 项目: 'artifact.html', 大小: kb + ' KiB', 状态: '格式有效，可冻结提交' }],
      }
    },
  }
}

export const htmlProject: Project = createHtmlProject()
