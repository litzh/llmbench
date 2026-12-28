import { globSync, readFileSync, statSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

type Workspace = {
  dir: string
  name: string
  dependencies: Set<string>
  exports?: unknown
}
type Edge = { specifier: string; kind: string; line: number }
type Finding = {
  caller: string
  line: number
  target: string
  rules: string[]
  kind: string
}

const slash = (path: string) => path.split(sep).join('/')
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))

function workspaces(root: string): Workspace[] {
  const patterns: string[] = json(join(root, 'package.json')).workspaces
  return globSync(
    patterns.map((p) => p + '/package.json'),
    { cwd: root },
  ).map((file) => {
    const pkg = json(join(root, file))
    return {
      dir: slash(dirname(file)),
      name: pkg.name,
      dependencies: new Set([
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.peerDependencies ?? {}),
        ...Object.keys(pkg.optionalDependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
      ]),
      exports: pkg.exports,
    }
  })
}

// Evaluate only static paths. Never execute workspace code during the check.
function literal(node: ts.Node | undefined, constants: Map<string, string>): string | undefined {
  if (node && ts.isIdentifier(node)) return constants.get(node.text)
  if (!node) return
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
    return literal(node.expression, constants)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = literal(node.left, constants)
    const right = literal(node.right, constants)
    if (left !== undefined && right !== undefined) return left + right
  }
  if (ts.isTemplateExpression(node)) {
    let path = node.head.text
    for (const span of node.templateSpans) {
      const part = literal(span.expression, constants)
      if (part === undefined) return
      path += part + span.literal.text
    }
    return path
  }
  if (ts.isPropertyAccessExpression(node) && node.name.text === 'href')
    return literal(node.expression, constants)
  if (
    ts.isNewExpression(node) &&
    node.expression.getText() === 'URL' &&
    node.arguments?.[1]?.getText() === 'import.meta.url'
  )
    return literal(node.arguments[0], constants)
}

function imports(file: string): Edge[] {
  const source = readFileSync(file, 'utf8')
  const code = file.endsWith('.astro') ? (source.split(/^---\s*$/m)[1] ?? '') : source
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
  const edges: Edge[] = []
  let constants = new Map<string, string>()
  function add(node: ts.Node, path: ts.Node | undefined, kind: string) {
    const specifier = literal(path, constants)
    if (specifier)
      edges.push({
        specifier,
        kind,
        line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      })
  }
  function visit(node: ts.Node) {
    const parent = constants
    if (ts.isBlock(node) || ts.isFunctionLike(node)) {
      constants = new Map(parent)
      if (ts.isFunctionLike(node))
        for (const param of node.parameters) constants.delete(param.name.getText())
    }
    if (ts.isVariableDeclarationList(node)) {
      for (const decl of node.declarations) {
        if (!ts.isIdentifier(decl.name)) continue
        const name = decl.name.text
        constants.delete(name)
        if (node.flags & ts.NodeFlags.Const) {
          const value = literal(decl.initializer, constants)
          if (value) constants.set(name, value)
        }
      }
    } else if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const names = clause?.namedBindings
      const types =
        clause?.isTypeOnly ||
        (!clause?.name &&
          names &&
          ts.isNamedImports(names) &&
          names.elements.length > 0 &&
          names.elements.every((n) => n.isTypeOnly))
      add(node, node.moduleSpecifier, types ? 'type' : 'import')
    } else if (ts.isExportDeclaration(node)) {
      const names = node.exportClause
      const types =
        node.isTypeOnly ||
        (names &&
          ts.isNamedExports(names) &&
          names.elements.length > 0 &&
          names.elements.every((n) => n.isTypeOnly))
      add(node, node.moduleSpecifier, types ? 'export type' : 'export')
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node, node.argument.literal, 'type')
    } else if (ts.isExternalModuleReference(node)) {
      add(node, node.expression, 'require')
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword)
        add(node, node.arguments[0], 'dynamic')
      else if (node.expression.getText() === 'import.meta.resolve')
        add(node, node.arguments[0], 'resolve')
      else if (ts.isIdentifier(node.expression) && node.expression.text === 'require')
        add(node, node.arguments[0], 'require')
      else if (
        /^(?:.*\.)?(?:join|resolve|readFile|readFileSync|fetch)$/.test(node.expression.getText())
      )
        for (const arg of node.arguments)
          if (/(^|\/)content(\/|$)/.test(literal(arg, constants) ?? '')) add(node, arg, 'content')
    } else if (ts.isNewExpression(node) && node.expression.getText() === 'URL') {
      add(node, node, 'url')
    }
    ts.forEachChild(node, visit)
    constants = parent
  }
  visit(tree)
  return edges
}

// Apply target boundaries inside the old engine too, before the directories move.
const layers: Record<string, string[]> = {
  common: [],
  model: [],
  sandbox: [],
  legacy: ['common', 'model'],
  'workbench-ui': ['common', 'model', 'questions', 'experiments', 'catalog'],
  questions: ['common', 'model'],
  experiments: ['common', 'model', 'questions'],
  blackbox: ['common', 'model', 'questions'],
  poker: ['common'],
  'strudel-ear': ['common'],
}
function layer(pkg: Workspace, file: string) {
  if (pkg.name === '@llmbench/engine') {
    const part = file.slice(pkg.dir.length + 1).split('/')[0]
    if (part === 'chat.ts' || part === 'types.ts') return 'legacy'
  }
  return pkg.name.replace(/^@llmbench\//, '')
}
const app = (pkg: Workspace) => pkg.dir.startsWith('apps/')

// TypeScript does not resolve plain stylesheets. Only allow exact, existing CSS exports.
function exportedStyle(root: string, pkg: Workspace, path: string) {
  if (!path.endsWith('.css') || !pkg.exports || typeof pkg.exports !== 'object') return false
  const key = '.' + path.slice(pkg.name.length)
  const entry = (pkg.exports as Record<string, unknown>)[key]
  if (typeof entry !== 'string' || !entry.startsWith('./') || !entry.endsWith('.css')) return false
  const file = resolve(root, pkg.dir, entry)
  return (
    file.startsWith(resolve(root, pkg.dir) + sep) &&
    statSync(file, { throwIfNoEntry: false })?.isFile()
  )
}

const nodePath = /\/(?:node(?:[./-]|$)|[^/]+\.node\.)/

function reaches(
  graph: Map<string, Set<string>>,
  from: string,
  to: string,
  seen = new Set<string>(),
): boolean {
  if (from === to) return true
  if (seen.has(from)) return false
  seen.add(from)
  for (const next of graph.get(from) ?? []) if (reaches(graph, next, to, seen)) return true
  return false
}

export function inspectArchitecture(root: string) {
  const packages = workspaces(root)
  // Root pins select a single SDK/game version. Each consumer must still declare it.
  const pinned = Object.keys(json(join(root, 'package.json')).dependencies ?? {})
  const names = new Set(packages.map((p) => p.name))
  const graph = new Map(
    packages.map((p) => [p.name, new Set([...p.dependencies].filter((name) => names.has(name)))]),
  )
  const findings: Finding[] = []
  const options = {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    customConditions: ['browser'],
  }
  const cache = ts.createModuleResolutionCache(root, (path) => path, options)
  for (const pkg of packages) {
    if (!app(pkg) && !pkg.exports)
      findings.push({
        caller: pkg.dir + '/package.json',
        line: 0,
        kind: 'manifest',
        target: pkg.name,
        rules: ['exports'],
      })
    const sources = globSync(pkg.dir + '/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,astro}', {
      cwd: root,
      exclude: ['node_modules', 'dist', 'tests', 'test-results', 'playwright-report'].map(
        (dir) => '**/' + dir + '/**',
      ),
    })
    for (const source of sources) {
      const caller = slash(source)
      const from = layer(pkg, caller)
      const restricted = Object.hasOwn(layers, from)
      const universal = restricted && !nodePath.test(caller)
      for (const { specifier, kind, line } of imports(join(root, source))) {
        const rules: string[] = []
        const path = specifier.split('?')[0]
        const named = packages.find((p) => path === p.name || path.startsWith(p.name + '/'))
        const resolved =
          named || path.startsWith('.')
            ? ts.resolveModuleName(path, join(root, source), options, ts.sys, cache).resolvedModule
            : undefined
        const target = resolved
          ? slash(relative(root, resolved.resolvedFileName))
          : path.startsWith('.')
            ? slash(relative(root, resolve(root, dirname(source), path)))
            : path
        const dest = named ?? packages.find((p) => target.startsWith(p.dir + '/'))
        if (dest && dest !== pkg) {
          graph.get(pkg.name)!.add(dest.name)
          if (!named || !dest.exports || (!resolved && !exportedStyle(root, dest, path)))
            rules.push('deep')
          if (!pkg.dependencies.has(dest.name)) rules.push('undeclared')
        }
        const dependency = pinned.find((name) => name === path || path.startsWith(name + '/'))
        if (!named && dependency && !pkg.dependencies.has(dependency)) rules.push('undeclared')
        if (path === 'web-harness' || path.startsWith('web-harness/')) {
          if (
            ['common', 'model'].includes(from) ||
            (restricted && from !== 'workbench-ui' && /^web-harness\/(ui|studio)(\/|$)/.test(path))
          )
            rules.push('reverse')
          if (universal && path === 'web-harness/build') rules.push('node')
        }
        if (!named && path.startsWith('@llmbench/')) rules.push('unknown')
        const to = dest ? layer(dest, target) : ''
        if (
          dest &&
          ((app(dest) && dest !== pkg) ||
            (to !== from && restricted && !layers[from].includes(to)) ||
            (from === 'publishing' && to === 'local') ||
            (from === 'engine' && ['publishing', 'local', 'switchrun'].includes(to)) ||
            (from === 'switchrun' && ['engine', 'publishing', 'local'].includes(to)))
        )
          rules.push('reverse')
        if (
          universal &&
          (isBuiltin(path) ||
            ['local', 'publishing', 'cli'].includes(to) ||
            nodePath.test(target) ||
            (named && path.endsWith('/node')))
        )
          rules.push('node')
        if (restricted) {
          if (kind === 'content' || /(^|\/)content(\/|$)/.test(target)) rules.push('content')
          else if (!dest && path.startsWith('.')) rules.push('outside')
        }
        if (rules.length) findings.push({ caller, line, target, kind, rules })
      }
    }
  }
  for (const [from, deps] of graph) {
    for (const to of deps)
      if (reaches(graph, to, from))
        findings.push({
          caller: from,
          line: 0,
          kind: 'workspace',
          target: to,
          rules: ['cycle'],
        })
  }
  return findings
}

export function compareMigration(findings: Finding[], list: string) {
  const remaining = new Map<string, number>()
  const errors: string[] = []
  for (const line of list.split(/\r?\n/)) {
    if (!line.startsWith('| `')) continue
    const columns = line
      .split('|')
      .slice(1, -1)
      .map((s) => s.trim())
    if (columns.length !== 5 || columns.some((s) => !s)) {
      errors.push('迁移记录缺少字段 ' + line)
      continue
    }
    const key = '| ' + columns.slice(0, 4).join(' | ')
    remaining.set(key, (remaining.get(key) ?? 0) + 1)
  }
  for (const { caller, target, rules, kind, line } of findings) {
    const key = '| `' + caller + '` | ' + kind + ' | `' + target + '` | ' + rules.join(', ')
    const count = remaining.get(key) ?? 0
    if (count) remaining.set(key, count - 1)
    else errors.push('新增违规 ' + caller + ':' + line + ' ' + key)
  }
  for (const [key, count] of remaining)
    for (let i = 0; i < count; i++) errors.push('请移除失效例外 ' + key)
  return errors
}

if (process.argv[1] === import.meta.filename) {
  const root = resolve(import.meta.dirname, '..')
  const findings = inspectArchitecture(root)
  const errors = compareMigration(
    findings,
    readFileSync(join(root, 'docs/architecture/migration.md'), 'utf8'),
  )
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  } else console.log('架构检查通过，待迁移 ' + findings.length + ' 项')
}
