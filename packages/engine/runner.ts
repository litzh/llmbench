import {
  ENGINE,
  type Dataset,
  type Experiment,
  type Question,
  type Progress,
  type Prediction,
} from './types.ts'
import { ensure, sha } from '@llmbench/common'
import { optionsSchema, endpoint, type Options, RequestError } from '@llmbench/model'
import { request, payload, type History, type Reply } from './chat.ts'
import { verify } from './score.ts'
import { observeGeminiCode } from './switchmaze/gemini.ts'

export async function createRun(
  b: Dataset,
  suite: string,
  ids: string[],
  config: Options,
  base: string,
): Promise<Experiment> {
  const parsed = optionsSchema.parse(config)
  return verify(
    {
      version: ENGINE,
      id: crypto.randomUUID(),
      created: Date.now(),
      benchmark: b.id,
      hash: b.hash,
      suite,
      ids,
      suiteHash: await sha(ids),
      ...(b.structures && {
        structureHashes: Object.fromEntries(
          b.structures
            .filter((s) => ids.some((id) => id.split('-')[0] === s.id))
            .map((s) => [s.id, s.hash]),
        ),
      }),
      endpointHash: await sha(endpoint(base, parsed.api, parsed.model)),
      config: parsed,
      state: 'paused',
      predictions: [],
      active: [],
      elapsed: 0,
    },
    b,
  )
}
export interface Host {
  base: string
  key: string
  image: (q: Question) => Promise<Uint8Array>
  save: (record: Experiment) => Promise<void>
  send?: typeof fetch
  signal: AbortSignal
  paused: () => boolean
  pauseSignal?: AbortSignal
}
const delay = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', stop, { once: true })
  })
export async function runExperiment(
  input: Experiment,
  b: Dataset,
  questions: Question[],
  host: Host,
) {
  const run = await verify(input, b)
  ensure(run.state !== 'completed', '该实验已完成')
  const url = endpoint(host.base, run.config.api, run.config.model)
  ensure(run.endpointHash === (await sha(url)), '服务地址与原实验不符')
  const o = run.config,
    cp = o.protocol === 'checkpoint'
  const start = Date.now(),
    previous = run.elapsed
  // Monotonic within each session, including elapsed wall time after suspension.
  const origin = performance.now()
  let last = start
  const clock = () =>
    (last = Math.max(last, Date.now(), start + Math.floor(performance.now() - origin)))
  const controller = new AbortController(),
    signal = AbortSignal.any([controller.signal, host.signal])
  const halt = new AbortController()
  const dispatch = AbortSignal.any([
    signal,
    halt.signal,
    ...(host.pauseSignal ? [host.pauseSignal] : []),
  ])
  const paused = () => dispatch.aborted || host.paused()
  let chain = Promise.resolve(),
    nextStart = 0
  function save() {
    run.elapsed = previous + Math.max(0, clock() - start) / 1000
    const copy = structuredClone(run)
    chain = chain.then(() => host.save(copy))
    return chain
  }
  // Claim a slot only when it becomes available. A cancelled waiter must not
  // reserve a future minute ahead of a checkpoint on an already started question.
  async function gate(deadline = Infinity, first = false) {
    while (true) {
      if (first && paused()) return false
      const now = clock()
      if (now >= deadline) return false
      if (now >= nextStart) {
        nextStart = now + (o.rpm ? 60000 / o.rpm : 0)
        return true
      }
      const until = Math.min(nextStart, deadline)
      // Older embedders expose only a callback, without a pause notification.
      const poll = first && !host.pauseSignal ? 250 : Infinity
      try {
        await delay(Math.min(until - now, poll), first ? dispatch : signal)
      } catch (error) {
        if (first && dispatch.aborted) return false
        throw error
      }
    }
  }
  const lookup = new Map(questions.map((q) => [q.id, q]))
  const done = new Set(run.predictions.map((p) => p.id))
  const pending = run.ids
    .filter((id) => !done.has(id))
    .sort(
      (a, b) =>
        Number(run.active.some((p) => p.id === b)) - Number(run.active.some((p) => p.id === a)),
    )
  async function solve(q: Question) {
    let image: string | undefined
    if (q.image) {
      const bytes = await host.image(q)
      ensure(q.imageHash === (await sha(bytes)), '题图摘要不匹配，请重新加载题库')
      let raw = ''
      for (let i = 0; i < bytes.length; i += 16384)
        raw += String.fromCharCode(...bytes.subarray(i, i + 16384))
      image = 'data:image/png;base64,' + btoa(raw)
    }
    const prior = run.active.find((p) => p.id === q.id)
    if (!prior || !cp) {
      if (!(await gate(Infinity, true)) || paused()) return
    }
    signal.throwIfAborted()
    const p: Progress = prior ?? {
      id: q.id,
      started: clock(),
      attempts: [],
      checkpoints: [],
      requiresContext: false,
    }
    if (!prior) run.active.push(p)
    if (!cp) p.started = clock()
    const elapsed = () =>
      Math.max(p.checkpoints.at(-1)?.elapsed_seconds ?? 0, (clock() - p.started) / 1000)
    if (cp && prior && p.started > clock()) throw new Error('本机时钟与记录不一致')
    const deadline = cp ? p.started + o.timeout * 1000 : Infinity
    const history: History[] = p.checkpoints.map((event, i) => ({ event, id: 'restored_' + i }))
    async function finish(status: Prediction['status'], response = '', error?: string) {
      const seconds = elapsed()
      if (cp && seconds >= o.timeout) {
        status = 'timeout'
        response = ''
      }
      run.predictions.push({
        ...p,
        response,
        status,
        ...(error ? { error } : {}),
        latency_seconds: cp ? (status === 'timeout' ? o.timeout : seconds) : seconds,
      })
      run.active = run.active.filter((a) => a.id !== q.id)
      await save()
    }
    if (clock() >= deadline) return finish('timeout')
    if (prior?.requiresContext) return finish('api_error', '', '供应商的临时会话已丢失')
    // A restored checkpoint still has its original deadline, but no request
    // for it has been sent in this session. Leave it intact on a dispatch stop.
    if (prior && cp) {
      const ready = await gate(deadline, true)
      if (paused()) return
      if (!ready) return finish('timeout')
    }
    let retry = 0,
      wait = false
    while (true) {
      if (wait && !(await gate(deadline))) return finish('timeout')
      signal.throwIfAborted()
      wait = true
      if (clock() >= deadline) return finish('timeout')
      const prepared = payload(o, q.prompt, image, history)
      const usage = { input: null, output: null }
      p.attempts.push(usage)
      await save()
      signal.throwIfAborted()
      const until = cp ? deadline : clock() + o.timeout * 1000
      if (clock() >= until) {
        p.attempts.pop()
        return finish('timeout')
      }
      const timer = new AbortController()
      const alarm = setTimeout(() => timer.abort(), Math.max(0, until - clock()))
      let reply: Reply,
        received = false
      try {
        let codeUsed = false
        const send = host.send ?? fetch
        reply = await request(
          url,
          host.key,
          prepared,
          AbortSignal.any([signal, timer.signal]),
          usage,
          () => {
            received = true
          },
          b.id === 'switchmaze' && o.api === 'gemini'
            ? observeGeminiCode(send, () => {
                codeUsed = true
              })
            : send,
        )
        if (timer.signal.aborted || clock() >= until) return finish('timeout')
        if (codeUsed) return finish('tool_call')
      } catch (e) {
        if (signal.aborted) return
        const timed = timer.signal.aborted || clock() >= until
        const http = e instanceof RequestError ? e : null
        const transient = http
          ? [408, 429].includes(http.code) || http.code >= 500
          : timed || e instanceof TypeError
        const ms = (http?.delay || 2 ** retry) * 1000
        if (transient && !received && retry < o.retries && clock() + ms < deadline) {
          retry++
          await delay(ms, signal)
          continue
        }
        if (
          !timed &&
          !received &&
          (!http || [400, 401, 402, 403, 404, 422, 429].includes(http.code))
        )
          halt.abort()
        return finish(
          timed ? 'timeout' : 'api_error',
          '',
          timed ? '请求超时' : (http?.message ?? '连接或响应异常，请检查网关、跨域权限及返回格式'),
        )
      } finally {
        clearTimeout(alarm)
      }
      retry = 0
      if (reply.status !== 'checkpoint') return finish(reply.status, reply.response)
      if (history.some((h) => h.id === reply.call.id)) return finish('tool_call')
      const t = elapsed()
      if (t >= o.timeout) return finish('timeout')
      const event = { elapsed_seconds: t, answer: reply.call.answer }
      p.checkpoints.push(event)
      const opaque =
        Array.isArray(reply.raw) &&
        reply.raw.some(
          (item: any) =>
            item?.type === 'reasoning' ||
            item?.type === 'thinking' ||
            item?.type === 'redacted_thinking' ||
            item?.thought ||
            item?.thoughtSignature,
        )
      p.requiresContext ||= !!(reply.reasoning || reply.content || opaque)
      history.push({
        id: reply.call.id,
        wireId: reply.wireId,
        event,
        reasoning: reply.reasoning,
        content: reply.content,
        raw: reply.raw,
      })
      await save()
    }
  }
  async function worker() {
    while (!paused()) {
      const id = pending.shift()
      if (!id) return
      const question = lookup.get(id)
      ensure(question, '未知题号')
      await solve(question)
    }
  }
  run.state = 'running'
  await save()
  const workers = Array.from({ length: Math.min(o.concurrency, pending.length) }, () => worker())
  try {
    await Promise.all(workers)
  } catch (error) {
    controller.abort()
    await Promise.allSettled(workers)
    if (!host.signal.aborted) {
      run.state = 'stopped'
      await save()
      throw error
    }
  }
  run.predictions.sort((p, q) => run.ids.indexOf(p.id) - run.ids.indexOf(q.id))
  run.state =
    run.predictions.length === run.ids.length
      ? 'completed'
      : host.signal.aborted
        ? 'stopped'
        : 'paused'
  await save()
  return run
}
