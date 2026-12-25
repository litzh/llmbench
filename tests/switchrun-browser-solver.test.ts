import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { test, type TestContext } from 'node:test'
import { TIME_LIMIT } from '../packages/engine/switchrun/arena.ts'
import { VERSION } from '../packages/engine/switchrun/game.ts'
import { levels } from '../packages/engine/switchrun/levels.ts'
import { solutions } from '../packages/engine/switchrun/solutions.ts'
import { runBaseline } from '../apps/site/src/components/switchrun/browserSolver.ts'

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null
  onmessageerror: (() => void) | null = null
  onerror: ((event: Event) => void) | null = null
  sent: unknown[] = []
  stops = 0

  postMessage(data: unknown) {
    this.sent.push(data)
  }
  terminate() {
    this.stops++
  }
}

function mockWorkers(t: TestContext) {
  const workers: FakeWorker[] = []
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    value: class extends FakeWorker {
      constructor(url: URL, options: WorkerOptions) {
        super()
        assert.match(url.pathname, /solver\.worker\.ts$/)
        assert.equal(options.type, 'module')
        workers.push(this)
      }
    },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original)
    else Reflect.deleteProperty(globalThis, 'Worker')
    for (const worker of workers) {
      assert.equal(worker.stops, 1)
      assert.equal(worker.onmessage, null)
      assert.equal(worker.onerror, null)
      assert.equal(worker.onmessageerror, null)
    }
  })
  return workers
}

test('浏览器只发送匿名地图，主线程复验快照上的按键并计算真实帧数', async (t) => {
  const workers = mockWorkers(t)
  const { signal } = new AbortController()
  const map = { ...levels[0], rows: levels[0].rows.slice(), referenceFrames: 42 }
  const result = runBaseline('beam', map, signal)
  map.rows[0] = ''
  const [worker] = workers
  worker.onmessage!({ data: 'ready' })
  assert.deepEqual(worker.sent, [
    { id: 'beam', map: { name: 'map-001', version: VERSION, rows: levels[0].rows } },
  ])
  worker.onmessage!({ data: solutions[0] })
  const trial = await result
  assert.equal(trial.status, 'ok')
  assert.equal(trial.frames, 362)
  assert.deepEqual(trial.moves, solutions[0])
  assert.equal(getEventListeners(signal, 'abort').length, 0)
})

test('浏览器拒绝无效按键和伪造的结果，空数组单独记为未解', async (t) => {
  const workers = mockWorkers(t)
  const { signal } = new AbortController()
  for (const data of [[], [[1, 0]], [...solutions[0], [1, 2]], { moves: solutions[0] }]) {
    const result = runBaseline('sprint', levels[0], signal)
    const worker = workers.at(-1)!
    worker.onmessage!({ data: 'ready' })
    worker.onmessage!({ data })
    const trial = await result
    assert.equal(trial.status, Array.isArray(data) && !data.length ? 'unsolved' : 'invalid')
    assert.equal(trial.moves, undefined)
  }
})

test('取消会立即终止独立线程，旧消息不影响新一局，已取消的信号不再启动线程', async (t) => {
  const workers = mockWorkers(t)
  const controller = new AbortController()
  const first = runBaseline('sprint', levels[0], controller.signal)
  const stale = workers[0].onmessage!
  stale({ data: 'ready' })
  controller.abort()
  assert.equal(workers[0].stops, 1)
  assert.equal((await first).status, 'cancelled')
  const next = runBaseline('explore', levels[0], new AbortController().signal)
  stale({ data: solutions[0] })
  assert.equal(workers[1].stops, 0)
  workers[1].onmessage!({ data: 'ready' })
  workers[1].onmessage!({ data: [] })
  assert.equal((await next).status, 'unsolved')
  assert.equal((await runBaseline('beam', levels[0], controller.signal)).status, 'cancelled')
  assert.equal(workers.length, 2)
})

test('模块启动异常不计入未解，加载完成后才开始 30 秒倒计时', async (t) => {
  const workers = mockWorkers(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { signal } = new AbortController()
  const failed = runBaseline('beam', levels[0], signal)
  workers[0].onerror!(new Event('error'))
  assert.equal((await failed).status, 'error')
  const stalled = runBaseline('beam', levels[0], signal)
  t.mock.timers.tick(TIME_LIMIT)
  assert.equal((await stalled).status, 'error')
  const slow = runBaseline('explore', levels[0], signal)
  t.mock.timers.tick(500)
  workers[2].onmessage!({ data: 'ready' })
  t.mock.timers.tick(TIME_LIMIT - 1)
  assert.equal(workers[2].stops, 0)
  t.mock.timers.tick(1)
  assert.deepEqual(await slow, { status: 'timeout', elapsedMs: TIME_LIMIT })
  assert.equal(getEventListeners(signal, 'abort').length, 0)
})
