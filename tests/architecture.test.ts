import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { compareMigration, inspectArchitecture } from '../tools/architecture.ts'

function project(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'llmbench-architecture-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function write(file: string, value: string | object) {
    const path = join(root, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
  }
  write('package.json', {
    workspaces: ['packages/*', 'apps/*'],
    dependencies: { 'web-harness': '0.1.0', rotation: '0.1.0', modelkit: '0.1.0' },
  })
  mkdirSync(join(root, 'node_modules/@llmbench'), { recursive: true })
  function workspace(dir: string, source: string, deps: string[] = []) {
    const name = '@llmbench/' + dir.split('/').at(-1)
    write(dir + '/package.json', {
      name,
      type: 'module',
      exports: { '.': './index.ts', './node': './node.ts' },
      dependencies: Object.fromEntries(deps.map((d) => ['@llmbench/' + d, '*'])),
    })
    write(dir + '/index.ts', source)
    symlinkSync(join(root, dir), join(root, 'node_modules', name), 'junction')
  }
  return { workspace, write, scan: () => inspectArchitecture(root) }
}

test('允许公开入口和独立的 Node 入口，拒绝跨包路径与未导出子路径', (t) => {
  const { workspace, write, scan } = project(t)
  workspace('packages/model', 'export type Message = string')
  write('packages/model/node.ts', "import 'node:fs'")
  write('packages/model/private.ts', 'export const raw = 1')
  workspace('packages/questions', "export type { Message } from '@llmbench/model'", ['model'])
  workspace('apps/cli', "import '@llmbench/model/node'", ['model'])
  write('apps/cli/dist/bundle.js', "import '../../hidden.ts'")
  assert.deepEqual(scan(), [])
  write(
    'packages/questions/lazy.ts',
    `
    const name = 'model'
    import(\`@llmbench/\${name}/private\`)
    export * from '../model/private.ts'
    type Alias = import('../model/index.ts').Message
    import.meta.resolve('@llmbench/model/private')
    import(apiPath)
  `,
  )
  const issues = scan().sort((a, b) => a.line - b.line)
  assert.deepEqual(
    issues.map((i) => [i.kind, i.rules]),
    [
      ['dynamic', ['deep']],
      ['export', ['deep']],
      ['type', ['deep']],
      ['resolve', ['deep']],
    ],
  )
})

test('类型引用、拼接路径和重新导出均参与包级循环与方向检查', (t) => {
  const { workspace, scan } = project(t)
  workspace('packages/model', "import type { X } from '@llmbench/common'")
  workspace('packages/common', "export { type Y } from '@llmbench/questions'", ['questions'])
  workspace('packages/questions', "import('@llmbench/' + 'model')", ['model'])
  const issues = scan()
  assert.deepEqual(
    issues
      .filter((i) => i.kind === 'workspace')
      .map((i) => i.caller)
      .sort(),
    ['@llmbench/common', '@llmbench/model', '@llmbench/questions'],
  )
  assert.deepEqual(issues.find((i) => i.kind === 'type')?.rules, ['undeclared', 'reverse'])
  assert.deepEqual(issues.find((i) => i.kind === 'export type')?.rules, ['reverse'])
})

test('通用模块禁止依赖 Node 专属入口、应用、内置模块或直接加载仓库内容', (t) => {
  const { workspace, write, scan } = project(t)
  workspace('packages/model', "export * from './runtime.ts'")
  write(
    'packages/model/runtime.ts',
    `
    import { readFile } from 'fs/promises'
    import('node:crypto')
    import './node.ts'
    import '../../content/questions/Q0001/data.ts'
    const file = new URL('../../content/data.json', import.meta.url)
    readFile(join(root, 'content', 'questions'))
    import '@llmbench/cli'
  `,
  )
  workspace('apps/cli', '')
  const issues = scan()
  assert.equal(issues.filter((i) => i.rules.includes('node')).length, 4)
  assert.equal(issues.filter((i) => i.rules.includes('content')).length, 3)
  assert.ok(issues.some((i) => i.rules.includes('reverse')))
})

test('Node 入口仍隔离仓库内容，块级路径常量不会逃出包边界', (t) => {
  const { workspace, write, scan } = project(t)
  workspace('packages/common', '')
  write(
    'packages/common/node.ts',
    `
    import 'node:fs'
    import '../../content/questions/Q0001/question.yaml'
    const path = './helper.ts'
    function load() {
      const path = '../../tools/external/index.ts' as const
      return import(path)
    }
    import(path)
  `,
  )
  const issues = scan()
  assert.deepEqual(
    issues.map((i) => i.rules),
    [['content'], ['outside']],
  )
  assert.equal(issues[1].target, 'tools/external/index.ts')
})

test('迁移清单逐次匹配，不能掩盖重复新增的引用或保留过期例外', () => {
  const item = {
    caller: 'a.ts',
    target: 'b.ts',
    rules: ['deep'],
    kind: 'type',
    line: 1,
  }
  const list = '| `a.ts` | type | `b.ts` | deep | 公共入口 |'
  assert.deepEqual(compareMigration([item], list), [])
  assert.match(compareMigration([item], list.replace('公共入口', ''))[0], /缺少字段/)
  assert.match(compareMigration([item, { ...item, line: 2 }], list)[0], /新增违规 a.ts:2/)
  assert.match(compareMigration([], list)[0], /失效例外/)
  assert.equal(compareMigration([{ ...item, kind: 'import' }], list).length, 2)
})

test('共享服务不能反向调用控制台或 CLI，Engine 不依赖发布和本地服务', (t) => {
  const { workspace, scan } = project(t)
  workspace('apps/cli', '')
  workspace('apps/console', '')
  workspace('packages/local', "import '@llmbench/console'", ['console'])
  workspace('packages/publishing', "import '@llmbench/local'; import '@llmbench/cli'", [
    'local',
    'cli',
  ])
  workspace('packages/engine', "import '@llmbench/publishing'", ['publishing'])
  const issues = scan()
  assert.equal(issues.length, 4)
  assert.ok(issues.every((issue) => issue.rules.join() === 'reverse'))
})

test('隔离执行器仅在 Node 入口使用系统进程，不能反向引用平台服务', (t) => {
  const { workspace, write, scan } = project(t)
  workspace('packages/publishing', '')
  workspace('packages/sandbox', '', ['publishing'])
  write('packages/sandbox/node.ts', "import 'node:child_process'")
  assert.deepEqual(scan(), [])
  write('packages/sandbox/index.ts', "export * from './node.ts'")
  write('packages/sandbox/node.ts', "import '@llmbench/publishing'")
  assert.deepEqual(
    scan()
      .map((i) => i.rules.join())
      .sort(),
    ['node', 'reverse'],
  )
})

test('Poker 和 Strudel 专项可共享 Common，不能反向加载旧版引擎或平台服务', (t) => {
  const { workspace, write, scan } = project(t)
  write('package.json', { workspaces: ['packages/*', 'domains/*'] })
  workspace('packages/common', '')
  workspace('packages/engine', '')
  workspace('packages/publishing', '')
  for (const name of ['poker', 'strudel-ear']) {
    workspace('domains/' + name, "import '@llmbench/common'", ['common', 'engine', 'publishing'])
  }
  assert.deepEqual(scan(), [])
  for (const name of ['poker', 'strudel-ear']) {
    write(
      'domains/' + name + '/adapter.ts',
      "import type { Bank } from '@llmbench/engine'\nimport '@llmbench/publishing'",
    )
  }
  const issues = scan()
  assert.equal(issues.length, 4)
  assert.ok(issues.every((issue) => issue.rules.includes('reverse')))
})

test('应用只能加载已公开、存在且位于所属包内的样式', (t) => {
  const { workspace, write, scan } = project(t)
  workspace('packages/workbench-ui', '')
  write('packages/workbench-ui/package.json', {
    name: '@llmbench/workbench-ui',
    exports: {
      './theme.css': './base.css',
      './missing.css': './missing.css',
      './other.css': './../private.css',
    },
  })
  write('packages/workbench-ui/base.css', '')
  write('packages/private.css', '')
  workspace('apps/demo', "import '@llmbench/workbench-ui/theme.css'", ['workbench-ui'])
  assert.deepEqual(scan(), [])
  write(
    'apps/demo/private.ts',
    `import '@llmbench/workbench-ui/base.css'
import '@llmbench/workbench-ui/missing.css'
import '@llmbench/workbench-ui/other.css'`,
  )
  assert.deepEqual(
    scan().map((entry) => entry.rules),
    [['deep'], ['deep'], ['deep']],
  )
})

test('底层包不能加载评测工作台或题库，各应用不引用其他应用源码', (t) => {
  const { workspace, scan } = project(t)
  workspace('packages/questions', '')
  workspace('packages/workbench-ui', '')
  workspace(
    'packages/common',
    "export type { Question } from '@llmbench/questions'\nimport('@llmbench/workbench-ui')",
    ['questions', 'workbench-ui'],
  )
  workspace('apps/site', '')
  workspace('apps/console', "import '../site/index.ts'")
  const issues = scan()
  assert.equal(issues.length, 3)
  assert.ok(issues.every((issue) => issue.rules.includes('reverse')))
})

test('根目录锁定的独立项目也需要调用方声明依赖，覆盖类型与动态引用', (t) => {
  const { workspace, write, scan } = project(t)
  workspace(
    'packages/adapter',
    "export type { Key } from 'rotation/types'\nimport('modelkit/probes')\nimport 'rotation-helper'",
  )
  assert.deepEqual(
    scan().map(({ target, rules }) => [target, rules]),
    [
      ['rotation/types', ['undeclared']],
      ['modelkit/probes', ['undeclared']],
    ],
  )
  write('packages/adapter/package.json', {
    name: '@llmbench/adapter',
    exports: { '.': './index.ts' },
    dependencies: { rotation: '0.1.0', modelkit: '0.1.0' },
  })
  assert.deepEqual(scan(), [])
})

test('独立 Harness 依赖需声明，通用工作区禁止导入 UI 或服务端入口', (t) => {
  const { workspace, scan } = project(t)
  workspace(
    'packages/questions',
    "import 'web-harness/ui'\nimport 'web-harness/node'\nimport 'web-harness/build'",
  )
  const issues = scan()
  assert.deepEqual(
    issues.map((i) => i.rules),
    [
      ['undeclared', 'reverse'],
      ['undeclared', 'node'],
      ['undeclared', 'node'],
    ],
  )
})
