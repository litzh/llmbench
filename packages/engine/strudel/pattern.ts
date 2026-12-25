import * as core from '@strudel/core'
import { mini, m } from '@strudel/mini'
import { ensure } from '@llmbench/common'
import { STRUDEL_SOUNDS } from './dsl.ts'
import { parseStrudel } from './expression.ts'

core.setStringParser(mini)
const sounds = new Set(STRUDEL_SOUNDS.map((sound) => sound.id))
const library = { ...core, mini, m }

interface Hap {
  hasOnset(): boolean
  part: { begin: { valueOf(): number } }
  duration: { valueOf(): number }
  whole?: { begin: { valueOf(): number } }
  ensureObjectValue(): void
  value: Record<string, unknown>
}

export interface PatternInput {
  code: string
  durationSec: number
  cps: number
}

// Run in a disposable worker for submissions. Only repository-owned reference
// programs may be expanded synchronously by the build.
export function expandStrudel({ code, durationSec, cps }: PatternInput) {
  const program = parseStrudel(code)
  const effectiveCps = program.cps ?? cps
  const pattern = program.pattern(library) as { queryArc?: (a: number, b: number) => Hap[] }
  ensure(typeof pattern?.queryArc === 'function', '请提供有效的 Strudel 模式')
  const events = []
  for (const hap of pattern.queryArc(0, durationSec * effectiveCps)) {
    if (!hap.hasOnset()) continue
    const time = hap.part.begin.valueOf() / effectiveCps
    if (time < 0 || time >= durationSec) continue
    ensure(events.length < 2000, '事件密度过高（上限 2000），请检查 fast/倍速参数')
    hap.ensureObjectValue()
    const sound = hap.value.s
    ensure(
      sound === undefined || (typeof sound === 'string' && sounds.has(sound)),
      '仅支持音色库中的内置音色',
    )
    events.push({
      time,
      duration: Math.max(0.01, hap.duration.valueOf() / effectiveCps),
      cycle: hap.whole?.begin.valueOf(),
      value: hap.value,
    })
  }
  ensure(events.length, '在曲目时长内未产生任何有效音符或打击事件')
  return { effectiveCps, events }
}

export function checkStrudelSyntax(code: string, durationSec: number, cps: number) {
  const result = expandStrudel({ code, durationSec, cps })
  return { effectiveCps: result.effectiveCps, events: result.events.length }
}
