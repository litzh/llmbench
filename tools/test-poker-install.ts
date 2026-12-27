import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { sha } from '@llmbench/common'

const repo = resolve(import.meta.dirname, '..')
const name = 'poker-rogue-engine'
const version = '0.1.0'
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'poker-install-')))
const cwd = join(temp, 'client')
const installed = join(cwd, 'node_modules', name)
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const { poker } = read(join(repo, 'tests/fixtures/v0.5/domains.json'))
const env = { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', ENGINE_ROOT: '' }

function npm(dir: string, args: string[]) {
  const npmCli = process.env.npm_execpath
  args = [...args, '--ignore-scripts', '--offline', '--cache', join(temp, 'cache')]
  return execFileSync(npmCli ? process.execPath : 'npm', npmCli ? [npmCli, ...args] : args, {
    cwd: dir,
    env,
    encoding: 'utf8',
    timeout: 60000,
  })
}

function install() {
  const manifest = fileURLToPath(import.meta.resolve('poker-rogue-engine/package.json'))
  const { root: engine, server } = JSON.parse(
    execFileSync(process.execPath, [join(repo, 'tools/poker-rogue/engine.mjs')], {
      cwd: temp,
      env,
      encoding: 'utf8',
    }),
  )
  assert.equal(join(engine, 'package.json'), manifest, '默认引擎必须来自已安装的依赖')
  assert.equal(server, join(engine, read(manifest).bin[name]))
  // npm 12 keys the pack report by name. Earlier versions return an array.
  const packs = JSON.parse(npm(engine, ['pack', '--pack-destination', temp, '--json']))
  const pack = Array.isArray(packs) ? packs[0] : packs[name]
  assert.equal(pack.name, name)
  mkdirSync(cwd)
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  npm(cwd, ['install', '--no-save', '--no-fund', '--no-audit', join(temp, pack.filename)])

  assert.equal(realpathSync(installed), installed, '必须使用本地 tarball 安装的副本')
  const pkg = read(join(installed, 'package.json'))
  assert.equal(pkg.name, name)
  assert.equal(pkg.version, version)
  const entry = pkg.exports['.']
  assert.equal(entry.types, './dist/index.d.ts')
  assert.equal(entry.default, './dist/index.js')
  assert.equal(pkg.types, entry.types)
  assert.equal(pkg.bin[name], 'dist/server/index.js')
  assert.ok(!existsSync(join(installed, 'src')))
  if (process.platform !== 'win32') {
    const executable = join(cwd, 'node_modules/.bin', name)
    assert.equal(realpathSync(executable), join(installed, pkg.bin[name]))
    accessSync(executable, constants.X_OK)
  }
  for (const path of [
    entry.types,
    entry.default,
    pkg.bin[name],
    pkg.bin['poker-rogue'],
    'dist/runner/process.mjs',
    'dist/ui/replay.css',
    'kit/catalog/jokers.json',
    'README.md',
    'data/decks.json',
    'examples/python/benchmark.py',
    'examples/python/client.py',
    'examples/python/greedy_agent.py',
    'examples/python/play.py',
    'examples/python/random_agent.py',
  ])
    assert.ok(statSync(join(installed, path)).size > 0, path)
  return pkg
}

// 在消费者目录解析发布的声明，禁止自动加载环境里的 @types 包。
function checkTypes() {
  writeFileSync(
    join(cwd, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        module: 'NodeNext',
        target: 'ES2023',
        noEmit: true,
        types: [],
      },
      files: ['client.mts'],
    }),
  )
  writeFileSync(
    join(cwd, 'client.mts'),
    `
    import { GameEnvironment, getGameData, type Action, type GameData } from 'poker-rogue-engine'
    const game = new GameEnvironment()
    const data: GameData = getGameData()
    const action: Action = { type: 'SELECT_BLIND' }
    game.request('reset', { deck: data.decks[0].id })
    game.request('step', { action })
  `,
  )
  const tsc = fileURLToPath(import.meta.resolve('typescript/bin/tsc'))
  execFileSync(process.execPath, [tsc, '-p', cwd], { cwd, env, stdio: 'inherit', timeout: 60000 })
}

// 两个客户端都只允许读取安装目录，且不允许 Node 直接运行 TypeScript。
async function replay(bin: string) {
  const requests = [
    { method: 'catalog', params: { category: 'decks', id: 'b_red' } },
    { method: 'reset', params: { seed: poker.seed } },
    ...poker.actions.flatMap((action: unknown) => [
      { method: 'legal_actions' },
      { method: 'step', params: { action } },
    ]),
    { method: 'stats' },
    { method: 'export_replay' },
    { method: 'close' },
  ].map((request, id) => ({ id, ...request }))
  const input = requests.map((r) => JSON.stringify(r)).join('\n') + '\n'
  function client(...args: string[]) {
    return execFileSync(
      process.execPath,
      [
        '--permission',
        '--allow-fs-read=' + cwd,
        '--no-global-search-paths',
        '--no-experimental-strip-types',
        ...args,
      ],
      { cwd, env, input, encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024 },
    )
  }
  const api = JSON.parse(
    client(
      '--input-type=module',
      '--eval',
      `
    import assert from 'node:assert/strict'
    import { readFileSync } from 'node:fs'
    import { GameEnvironment, getGameData } from 'poker-rogue-engine'
    import { GameEnvironment as BrowserGame } from 'poker-rogue-engine/browser'
    import { playerResources } from 'poker-rogue-engine/resources'
    assert.ok(getGameData().decksById.b_red)
    const game = new GameEnvironment()
    assert.deepEqual(new BrowserGame().request('reset', { seed: 'ABC' }), game.request('reset', { seed: 'ABC' }))
    assert.ok(playerResources()['process.mjs'].length)
    const results = readFileSync(0, 'utf8').trim().split('\\n').map((line) => {
      const { method, params } = JSON.parse(line)
      return game.request(method, params)
    })
    process.stdout.write(JSON.stringify(results))
  `,
    ),
  )
  const replies = client(join(installed, bin))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(replies.length, requests.length)
  const observations = []
  const actions = []
  const scores = []
  for (const { id, method } of requests) {
    const reply = replies[id]
    assert.equal(reply.id, id)
    assert.equal(reply.ok, true, method)
    const value = reply.result
    assert.deepEqual(value, api[id], method)
    if (method === 'reset') observations.push(value)
    if (method === 'legal_actions') {
      assert.equal(value.hasMore, false)
      actions.push(value.actions)
    }
    if (method === 'step') {
      observations.push(value.observation)
      for (const event of value.events)
        if (event.type === 'HAND_SCORED') scores.push(event.handScore)
    }
    if (method === 'stats') assert.deepEqual(value, poker.stats)
    if (method === 'export_replay') assert.deepEqual(value.actions, poker.actions)
  }
  assert.deepEqual(scores, poker.handScores)
  assert.equal(await sha(observations), poker.observationsHash)
  assert.equal(await sha(actions), poker.legalActionsHash)
}

function evaluate(label: string, engineRoot = '', explicit?: string) {
  const out = join(temp, label)
  // 各次评测使用独立开发额度库，从同一固定种子开始。
  execFileSync(
    process.execPath,
    [
      join(repo, 'tools/poker-rogue/evaluate.mjs'),
      '--agent',
      join(repo, 'tools/poker-rogue/kit/examples'),
      '--mode',
      'smoke',
      '--games',
      '1',
      '--model',
      'installation',
      '--state',
      out + '-state',
      '--out',
      out,
      ...(explicit ? ['--engine', explicit] : []),
    ],
    { cwd, env: { ...env, ENGINE_ROOT: engineRoot }, stdio: 'pipe', timeout: 75000 },
  )
  const report = read(join(out, 'report.json'))
  assert.equal(report.engine, version)
  assert.equal(report.summary.completed, 1)
  assert.equal(report.games[0].seed, poker.seed)
  return report.games
}

try {
  const pkg = install()
  checkTypes()
  await replay(pkg.bin[name])
  const log = JSON.parse(
    execFileSync(
      process.execPath,
      [join(installed, pkg.bin['poker-rogue']), 'play', '--seed', poker.seed],
      { cwd, env, encoding: 'utf8' },
    ),
  )
  assert.equal(log.config.seed, poker.seed)
  assert.ok(log.actions.length > 0)
  const pinned = evaluate('pinned')
  assert.deepEqual(evaluate('external', join(temp, 'missing'), installed), pinned)
  assert.deepEqual(evaluate('configured', installed), pinned)
  writeFileSync(join(installed, 'package.json'), JSON.stringify({ ...pkg, version: '0.2.0' }))
  assert.throws(() => evaluate('wrong', installed), /0\.1\.0/)
  assert.ok(!existsSync(join(temp, 'wrong-state')), '不兼容引擎不能消耗开发额度')
  console.log(
    'Poker 独立安装验收通过，模块与 JSON Lines 保持 v0.5 回放，独立安装与锁定依赖评测一致。',
  )
} finally {
  rmSync(temp, { recursive: true, force: true })
}
