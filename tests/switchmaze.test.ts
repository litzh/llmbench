import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { mazeBank, mazeSession } from '../packages/cli/switchmaze.ts'
import { grade, score, verify } from '../packages/engine/score.ts'
import { bankHash, optionsSchema, sha, type Options } from '../packages/engine/types.ts'
import { createRun, runExperiment } from '../packages/engine/runner.ts'
import { solve } from '../packages/engine/switchmaze/solver.ts'
import { initial, step, solid } from '../packages/engine/switchmaze/game.ts'
import { summarizeMaze } from '../packages/engine/switchmaze/score.ts'

const path = 'content/benchmarks/switchmaze/'
const json = (file: string) => JSON.parse(readFileSync(path + file + '.json', 'utf8'))
const spec = parse(readFileSync(path + 'benchmark.yaml', 'utf8'))
const bank = mazeBank(json('maps'))
const ids = bank.questions.map((q) => q.id)
const dataset = {
  id: spec.id,
  hash: await bankHash(spec.id, spec.dataset.id, bank),
  suites: [{ id: 'all', ids, hash: await sha(ids), title: 'all' }],
}

test('Switch Maze 固定 40 张 v3.1 地图，每个难度两种机关各五题，题面无答案', () => {
  assert.equal(dataset.hash, spec.dataset.hash)
  assert.equal(ids.length, 40)
  assert.deepEqual(
    ids,
    Array.from({ length: 40 }, (_, i) => 'maze-' + String(i + 1).padStart(2, '0')),
  )
  for (const level of ['入门', '进阶', '困难', '专家'])
    for (const v of ['release', 'normal']) {
      assert.equal(
        bank.questions.filter((q) => q.difficulty === level && q.variant === v).length,
        5,
      )
    }
  for (const q of bank.questions) {
    const k = bank.keys[q.id]
    assert.ok(k.maze)
    assert.match(q.prompt, /禁止调用任何工具.*禁止写代码/)
    assert.doesNotMatch(q.prompt, /最短|最优|参考答案|专家|maze-|[UDLR]{6,}/)
    assert.equal(q.prompt.includes('松发'), q.variant === 'release')
    assert.ok(q.prompt.includes(k.maze.rows.join('\n')))
    assert.equal(grade(k, solve(k.maze).moves).maze?.score, 100)
  }
  const bad = json('maps')
  bad[1].rows = bad[0].rows
  assert.throws(() => mazeBank(bad), /重复/)
})

test('松发按旧墙通行，可站在新升起的墙上。绕路按效率得分，终点后多余指令无效', () => {
  const k = bank.keys['maze-21']
  const m = k.maze!
  const first = step(m, initial(m), 'U')
  const landed = step(m, first, 'U')
  assert.equal(first.mask, 0)
  assert.equal(solid(m.rows[landed.y][landed.x], landed.mask), true)
  assert.notEqual(step(m, landed, 'U'), landed)
  const optimal = 'UUUUUURRRRDDDD'
  assert.equal(grade(k, optimal).maze?.score, 100)
  assert.equal(grade(k, optimal + 'R').maze?.score, 0)
  const k1 = bank.keys['maze-01']
  assert.equal(grade(k1, 'UDRRUURRUULLUULLDD').maze?.score, 96.67)
  assert.equal(grade(k1, '无解').valid, false)
  assert.equal(grade(k1, '```text\n   \n```').valid, false)
  assert.equal(grade(k1, 'U'.repeat(65537)).valid, false)
  assert.equal(grade(k1, '```text\nrruu rruulluulldd\n```').maze?.score, 100)
})

test('复算三组独立会话，非法前缀停止，区分隐蔽死局与立即被困', () => {
  const rows = Object.fromEntries(
    ['sol', 'astra', 'luna'].map((model) => [
      model,
      mazeSession(json('runs/v31-' + model + '/answers'), bank),
    ]),
  )
  assert.deepEqual(
    Object.values(rows).map(({ summary: { maze: m } }) => [
      m.passed,
      m.average,
      m.dead,
      m.hidden,
      m.byDifficulty.expert.passed,
    ]),
    [
      [38, 94.96, 2, 1, 8],
      [33, 82.5, 4, 3, 4],
      [3, 7.5, 10, 9, 0],
    ],
  )
  const sol = rows.sol.detail.results
  assert.equal(sol['maze-12'].maze?.deadStep, 19)
  assert.equal(sol['maze-12'].maze?.hidden, false)
  assert.equal(sol['maze-28'].maze?.after, 9)
  assert.equal(sol['maze-32'].maze?.score, 98.54)
  const luna = rows.luna.detail.results
  assert.equal(luna['maze-20'].maze?.after, 19)
  assert.equal(luna['maze-06'].maze?.deadStep, 7)
  assert.equal(luna['maze-06'].maze?.errorStep, 11)
  assert.equal(luna['maze-06'].maze?.steps, 10)
  assert.equal(luna['maze-16'].status, 'empty_response')
  const raw = json('runs/v31-sol/answers')
  delete raw.answers['maze-40']
  assert.throws(() => mazeSession(raw, bank), /交齐/)
})

const base = 'https://gateway.example/v1'
const setup = (o: Partial<Options> = {}) =>
  createRun(
    dataset,
    'all',
    ids.slice(0, 2),
    optionsSchema.parse({ model: 'test', stream: false, ...o }),
    base,
  )
test('Strict 为每题发一个独立文本请求，无工具，不接受 Checkpoint、重试和篡改后的实验', async () => {
  await assert.rejects(setup({ protocol: 'checkpoint' }), /Strict/)
  await assert.rejects(setup({ retries: 1 }), /重试/)
  const requests: any[] = []
  const run = await runExperiment(await setup(), dataset, bank.questions, {
    base,
    key: '',
    signal: new AbortController().signal,
    paused: () => false,
    image: async () => assert.fail('不应请求图片'),
    save: async () => {},
    send: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)))
      const message =
        requests.length === 1
          ? { content: 'RRUURRUULLUULLDD' }
          : {
              tool_calls: [
                { id: 'tool', type: 'function', function: { name: 'checkpoint', arguments: '{}' } },
              ],
            }
      return Response.json({
        choices: [{ message, finish_reason: message.content ? 'stop' : 'tool_calls' }],
      })
    },
  })
  assert.equal(requests.length, 2)
  requests.forEach((body, i) => {
    assert.equal(body.tools, undefined)
    assert.deepEqual(body.messages, [{ role: 'user', content: bank.questions[i].prompt }])
  })
  assert.equal(run.predictions[1].status, 'tool_call')
  const scored = score(bank, await verify(run, dataset, true))
  assert.equal(scored.maze?.average, 50)
  assert.equal(scored.maze?.byMechanic.normal.total, 2)
  assert.equal(summarizeMaze(bank.questions.slice(0, 1), scored.results).average, 100)
  await assert.rejects(verify({ ...run, hash: '0'.repeat(64) }, dataset), /版本/)
  await assert.rejects(
    verify({ ...run, config: { ...run.config, protocol: 'checkpoint' } }, dataset),
    /Strict/,
  )
  await assert.rejects(verify({ ...run, score: 100 }, dataset))
})

test('Gemini 响应即便附带正确文本，出现代码执行块仍判工具违规', async () => {
  const run = await runExperiment(await setup({ api: 'gemini' }), dataset, bank.questions, {
    base,
    key: '',
    signal: new AbortController().signal,
    paused: () => false,
    image: async () => assert.fail(),
    save: async () => {},
    send: async () =>
      Response.json({
        candidates: [
          {
            content: {
              parts: [{ executableCode: { language: 'PYTHON' } }, { text: 'RRUURRUULLUULLDD' }],
            },
            finishReason: 'STOP',
          },
        ],
      }),
  })
  assert.deepEqual(
    run.predictions.map((p) => p.status),
    ['tool_call', 'tool_call'],
  )
  assert.equal(score(bank, run).maze?.passed, 0)
})
