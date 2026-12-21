import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { solo } from '../packages/engine/local/solo.ts'
import { type Job } from '../packages/engine/local/types.ts'
import { compile } from '../packages/engine/switchrun/game.ts'
import { judge, mapId } from '../packages/engine/switchrun/judge.ts'
import { levels } from '../packages/engine/switchrun/levels.ts'
import { sprint } from '../packages/engine/switchrun/solutions.ts'

function job(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'bench-solo-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const controller = new AbortController()
  const counts: number[] = []
  const ctx: Job = {
    dir,
    work: dir,
    base: 'http://127.0.0.1/s/fake',
    mode: 'local',
    option: '',
    signal: controller.signal,
    progress(done) {
      counts.push(done)
    },
  }
  const get = async (path: string) =>
    (await solo.route!(ctx, 'GET', path, new URLSearchParams(), Buffer.alloc(0)))?.body
  const run = (source: string, query = '') =>
    solo.test(ctx, Buffer.from(source), new URLSearchParams(query))
  return { ctx, get, run, controller, counts }
}

test('SwitchRun 单人接口只展示公开题面，模板与类型可用，非法上传不会执行', async (t) => {
  const { get, ctx, run } = job(t)
  const maps = await get('/maps')
  assert.ok(Array.isArray(maps))
  assert.equal(maps.length, 15)
  for (const entry of maps) {
    assert.deepEqual(Object.keys(entry).sort(), ['id', 'map'])
    assert.ok(
      Object.keys(entry.map).every((k) => ['name', 'rows', 'version', 'motion'].includes(k)),
    )
  }
  for (const resource of ['/sdk', '/solver', '/maps/private', '/solution'])
    assert.equal(await get(resource), undefined)
  assert.match(String(await get('/rules')), /开关/)
  assert.match(String(await get('/api')), /512 KiB/)
  assert.match(String(await get('/types')), /type Move/)
  assert.match(solo.task(ctx), /\$BASE\/test\?map=practice-1/)
  const check = (code: string) => solo.check!(ctx, Buffer.from(code), new URLSearchParams())
  const result = (await check(String(await get('/example')))) as { valid: boolean }
  assert.equal(result.valid, true)
  await assert.rejects(check('export function solve() {return [[5,3]]}'), /按键/)
  await assert.rejects(check("import 'node:fs';export function solve(){return []}"), /执行失败/)
  await assert.rejects(run(' '.repeat(512 * 1024 + 1)), /512 KiB/)
  await assert.rejects(run(''), /UTF-8/)
  await assert.rejects(run('ignored', 'map=private-1'), /公开地图/)
  await assert.rejects(run('ignored', 'maps=private'), /公开地图/)
  await assert.rejects(run('ignored', 'map=practice-1&map=practice-2'), /公开地图/)
  assert.deepEqual(readdirSync(ctx.dir), [])
})

test('SwitchRun 单人对局记录可按官网格式重演，试跑单图不能冻结', async (t) => {
  const { run, ctx, counts } = job(t)
  const result = await run(
    'export function solve(){return ' + JSON.stringify(sprint) + '}',
    'map=practice-1',
  )
  assert.equal(result.eligible, false)
  assert.deepEqual(counts, [0, 1])
  assert.equal(result.rows![0].结果, '通关')
  assert.equal(result.rows![0].速度分, '120.00')
  const trace = JSON.parse(readFileSync(join(ctx.work, result.artifacts![0]), 'utf8'))
  const world = compile(levels[0])
  assert.equal(trace.id, 'practice-1')
  assert.equal(trace.mapId, mapId(world))
  assert.deepEqual(trace.moves, sprint)
  assert.deepEqual(trace.history, judge(world, trace.moves).history)
})

test('SwitchRun 单人完整试跑保留未通关按键，未解按零分计入均值', async (t) => {
  const { run, ctx, counts } = job(t)
  const result = await run('export function solve(){return [[1,2]]}')
  assert.equal(result.eligible, true)
  assert.deepEqual(
    counts,
    Array.from({ length: 16 }, (_, i) => i),
  )
  assert.equal(result.artifacts?.length, 15)
  assert.match(result.summary, /0\/15/)
  assert.match(result.summary, /0\.00/)
  const trace = JSON.parse(readFileSync(join(ctx.work, result.artifacts![0]), 'utf8'))
  assert.equal(trace.status, 'invalid')
  assert.deepEqual(trace.moves, [[1, 2]])
  assert.deepEqual(trace.history, judge(compile(levels[0]), trace.moves).history)
})

test('关闭单人会话后丢弃当前图记录、停止后续测试并清理临时目录', async (t) => {
  const { run, controller, ctx, counts } = job(t)
  const jobPromise = run(
    'export async function solve(){await new Promise(r=>setTimeout(r,50));return []}',
  )
  const timer = setTimeout(() => controller.abort(), 20)
  t.after(() => clearTimeout(timer))
  await assert.rejects(jobPromise, { name: 'AbortError' })
  assert.deepEqual(counts, [0])
  assert.deepEqual(readdirSync(ctx.dir), [])
})
