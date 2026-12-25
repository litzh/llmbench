import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { chromium } from '@playwright/test'
import { build, preview } from 'vite'

const root = mkdtempSync(join(tmpdir(), 'llmbench-standalone-'))
const repo = join(import.meta.dirname, '..')
const base = '/llmbench/'

function prepare() {
  cpSync(join(import.meta.dirname, 'harness-standalone'), root, { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'module' }))
  const modules = join(root, 'node_modules')
  mkdirSync(join(modules, '@llmbench'), { recursive: true })
  // Node 不会剥离 node_modules 内的 TS 类型。与 npm workspace 一样，在临时项目内链接源码。
  for (const name of ['common', 'model', 'harness']) {
    const dest = join(root, 'packages', name)
    cpSync(join(repo, 'packages', name), dest, {
      recursive: true,
      filter: (path) => basename(path) !== 'node_modules',
    })
    symlinkSync(dest, join(modules, '@llmbench', name), 'junction')
  }
  // 只复制已安装的运行时依赖，禁止测试项目复用主仓 node_modules。
  for (const name of ['fflate', 'quickjs-wasi', 'zod']) {
    cpSync(join(repo, 'node_modules', name), join(modules, name), { recursive: true })
  }
}

async function browserResult() {
  const config = { root, base, configFile: false, logLevel: 'error' } as const
  await build(config)
  const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } })
  try {
    const system = '/usr/bin/chromium'
    const fallback =
      !existsSync(chromium.executablePath()) && existsSync(system) ? system : undefined
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || fallback })
    try {
      const page = await browser.newPage()
      const workers: string[] = []
      const wasm: string[] = []
      page.on('worker', (worker) => workers.push(worker.url()))
      page.on('response', (response) => {
        if (response.ok() && response.url().endsWith('.wasm')) wasm.push(response.url())
      })
      const url = server.resolvedUrls!.local[0]
      assert.equal(new URL(url).pathname, base)
      await page.goto(url)
      const result = await page.evaluate('window.runHarness()')
      assert.ok(
        workers.some((path) => path.startsWith(url)),
        '未从站点子路径加载 Worker',
      )
      assert.ok(
        wasm.some((path) => path.startsWith(url)),
        '未从站点子路径加载 QuickJS WASM',
      )
      return result
    } finally {
      await browser.close()
    }
  } finally {
    await server.close()
  }
}

try {
  prepare()
  const node = JSON.parse(
    execFileSync(process.execPath, ['node.ts'], { cwd: root, encoding: 'utf8' }),
  )
  assert.deepEqual(
    node.scenarios.map((item: { id: string }) => item.id).sort(),
    ['catalyst-law', 'ledger-fix', 'lock-4state', 'q3-revenue', 'taro-sum'],
  )
  assert.deepEqual(await browserResult(), node)
  console.log(
    `独立 Harness 验收通过，Node 与浏览器的对话、回放、自定义任务和 ${node.scenarios.length} 项自测结果一致。`,
  )
} finally {
  rmSync(root, { recursive: true, force: true })
}
