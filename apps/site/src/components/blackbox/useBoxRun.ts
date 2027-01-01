import { useEffect, useRef, useState } from 'react'
import { gradeAnswers, snapshot, type SavedTrial } from '@llmbench/blackbox/record'
import { selectionVersion } from '@llmbench/blackbox/version'
import { hiddenFor, runPuzzle, type Progress } from '@llmbench/blackbox/protocol'
import { checkCode } from 'blackbox/sandbox/browser'
import type { Benchmark } from '../../lib/data'
import type { BoxRecord, Library } from '../../lib/local'
import type { TestConfig } from '../ModelTest'
import { puzzles } from './registry'

interface Callbacks {
  select?: (id: string) => void
  onBusy?: (busy: boolean) => void
  onComplete?: (id?: string) => void
}

// The single-question page and the batch workbench share the same protocol,
// isolated code checks and incremental local records.
export function useBoxRun(b: Benchmark, lib: Library, { select, onBusy, onComplete }: Callbacks) {
  const [record, view] = useState<BoxRecord>()
  const [notice, notify] = useState('')
  const [live, watch] = useState<Progress>()
  const [checking, check] = useState(false)
  const handle = useRef<AbortController | null>(null)
  const [elapsed, time] = useState(0)
  const start = useRef(0)
  const [running, setRunning] = useState(false)
  useEffect(() => () => handle.current?.abort(), [])
  useEffect(() => {
    if (!running) return
    const guard = (e: BeforeUnloadEvent) => e.preventDefault()
    const tick = setInterval(
      () => time(Math.floor((performance.now() - start.current) / 1000)),
      500,
    )
    window.addEventListener('beforeunload', guard)
    return () => {
      clearInterval(tick)
      window.removeEventListener('beforeunload', guard)
    }
  }, [running])
  function finish() {
    handle.current = null
    watch(undefined)
    check(false)
    setRunning(false)
    onBusy?.(false)
  }

  async function run({ url, key, options, scope, name }: TestConfig) {
    const selection = puzzles.filter((q) => scope.ids.includes(q.id))
    if (handle.current || !selection.length) return
    notify('')
    const controller = new AbortController(),
      signal = controller.signal
    handle.current = controller
    setRunning(true)
    onBusy?.(true)
    let r: BoxRecord
    try {
      const version = await selectionVersion(
        selection.map((t) => t.id),
        b.puzzleHashes,
      )
      r = {
        kind: 'blackbox',
        benchmark: b.id,
        ...version,
        created: Date.now(),
        id: crypto.randomUUID(),
        model: options.model,
        timeout: options.timeout,
        effort: options.effort,
        name:
          name ||
          options.model + ' · ' + (selection.length === 1 ? selection[0].title : scope.label),
        questions: selection.map((q) => snapshot(q, options.timeout)),
        trials: [],
      }
    } catch {
      finish()
      notify('题库版本信息不可用，请重新生成题库数据并刷新页面。')
      return
    }
    view(r)
    try {
      for (const q of selection) {
        signal.throwIfAborted()
        select?.(q.id)
        start.current = performance.now()
        time(0)
        const result: SavedTrial = await runPuzzle(q, options, url, key, signal, watch)
        if (result.submission) {
          result.grading = gradeAnswers(q, result, result.submission.answers)
          check(true)
          result.code = await checkCode(hiddenFor(q, result), result.submission.solution, signal)
          check(false)
        }
        signal.throwIfAborted()
        const previous = r.trials.length ? r : undefined
        r = { ...r, trials: [...r.trials, result] }
        view(r)
        try {
          r = await lib.saveProgress(r, previous)
          view(r)
        } catch {
          notify('试验已变化或本地写入失败，已停止后续请求。可下载本次记录。')
          break
        }
        if (result.error?.startsWith('接口请求失败') || result.error?.startsWith('连接失败')) break
      }
    } catch {
      notify(
        signal.aborted
          ? '已停止测试。服务商仍可能对在途请求计费。'
          : '试验意外中断，请检查浏览器和接口设置。',
      )
    } finally {
      select?.(selection[Math.max(0, r.trials.length - 1)].id)
      if (!r.trials.length) view(undefined)
      finish()
      onComplete?.(r.trials.length ? r.id : undefined)
    }
  }
  return {
    run,
    record,
    view,
    notice,
    notify,
    live,
    elapsed,
    checking,
    running,
    stop: () => handle.current?.abort(),
  }
}
