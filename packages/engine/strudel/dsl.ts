import * as core from '@strudel/core'
import { mini, m } from '@strudel/mini'
import { ensure } from '../types.ts'

export const STRUDEL_SAMPLE_RATE = 22050
export const STRUDEL_PROTOCOL = 'strudel-ear-1'

export interface StrudelSoundSpec {
  id: string
  category: 'drum' | 'synth' | 'instrument' | 'noise'
  label: string
  description: string
  previewCode: string
}

export const STRUDEL_SOUNDS: StrudelSoundSpec[] = [
  // Curated deterministic offline drums
  { id: 'bd', category: 'drum', label: '底鼓 Kick', description: '模拟合成低频冲击底鼓，支持 .decay() / .gain()', previewCode: 's("bd*2").gain(0.85)' },
  { id: 'sd', category: 'drum', label: '军鼓 Snare', description: '带中频腔体共振与白噪尾巴的电子军鼓', previewCode: 's("sd*2").gain(0.8)' },
  { id: 'hh', category: 'drum', label: '闭镲 Closed Hi-Hat', description: '高频短促金属闭镲', previewCode: 's("hh*4").gain(0.6)' },
  { id: 'oh', category: 'drum', label: '开镲 Open Hi-Hat', description: '较长衰减的高频开镲', previewCode: 's("oh*2").gain(0.55)' },
  { id: 'cp', category: 'drum', label: '拍手 Clap', description: '多层瞬态电子拍手', previewCode: 's("cp*2").gain(0.75)' },
  { id: 'rim', category: 'drum', label: '鼓边 Rimshot', description: '干脆的高中频敲击鼓边', previewCode: 's("rim*4").gain(0.7)' },
  { id: 'lt', category: 'drum', label: '低音通鼓 Low Tom', description: '低音区音高下滑通鼓', previewCode: 's("lt*2").gain(0.8)' },
  { id: 'mt', category: 'drum', label: '中音通鼓 Mid Tom', description: '中音区音高下滑通鼓', previewCode: 's("mt*2").gain(0.8)' },
  { id: 'ht', category: 'drum', label: '高音通鼓 High Tom', description: '高音区音高下滑通鼓', previewCode: 's("ht*2").gain(0.8)' },
  { id: 'cb', category: 'drum', label: '牛铃 Cowbell', description: '经典 808 双频金属牛铃', previewCode: 's("cb*4").gain(0.6)' },
  // Curated melodic instruments (deterministic pure Web Audio synthesis)
  { id: 'epiano', category: 'instrument', label: '电钢琴 E-Piano', description: '温暖柔和的 FM 电钢琴，适合和弦与分解琶音', previewCode: 'note("c4 e4 g4 b4").s("epiano").gain(0.55)' },
  { id: 'pluck', category: 'instrument', label: '拨弦 Pluck', description: '明亮短促的合成拨弦，适合主旋律与琶音', previewCode: 'note("c4 e4 g4 c5").s("pluck").gain(0.5)' },
  { id: 'bass', category: 'instrument', label: '合成贝斯 Sub/Acid Bass', description: '扎实厚重的滤波合成贝斯，适合低音线', previewCode: 'note("c2 c2 eb2 g1").s("bass").gain(0.6)' },
  { id: 'pad', category: 'instrument', label: '铺底音色 Warm Pad', description: '柔和宽广的失谐叠音铺底，起音平缓', previewCode: 'note("<[c3,eb3,g3] [ab2,c3,eb3]>").s("pad").gain(0.42)' },
  // Built-in superdough oscillator waveforms & noises
  { id: 'sine', category: 'synth', label: '正弦波 Sine', description: '纯净无泛音基频波形', previewCode: 'note("c4 e4 g4 c5").s("sine").gain(0.45)' },
  { id: 'triangle', category: 'synth', label: '三角波 Triangle', description: '温和少泛音波形，类似长笛/柔合成', previewCode: 'note("c4 e4 g4 c5").s("triangle").gain(0.45)' },
  { id: 'sawtooth', category: 'synth', label: '锯齿波 Sawtooth', description: '明亮全泛音波形，配合 .lpf() 极佳', previewCode: 'note("c3 eb3 g3 bb3").s("sawtooth").lpf(1400).gain(0.4)' },
  { id: 'square', category: 'synth', label: '方波 Square', description: '空心奇次泛音复古芯片音色', previewCode: 'note("c4 eb4 g4 c5").s("square").lpf(1800).gain(0.35)' },
  { id: 'supersaw', category: 'synth', label: '超级锯齿 Supersaw', description: '多声部失谐宽厚主音/和弦音色', previewCode: 'note("c3 g3 bb3 d4").s("supersaw").lpf(1600).gain(0.35)' },
  { id: 'pulse', category: 'synth', label: '脉冲波 Pulse', description: '可调脉宽复古合成音色', previewCode: 'note("c3 eb3 g3 bb3").s("pulse").lpf(1500).gain(0.35)' },
  { id: 'white', category: 'noise', label: '白噪声 White Noise', description: '全频段均匀噪声，可配合滤波器做扫频/打击感', previewCode: 's("white").decay(0.08).hpf(4000).gain(0.25)' },
  { id: 'pink', category: 'noise', label: '粉红噪声 Pink Noise', description: '低频更柔和的粉红噪声', previewCode: 's("pink").decay(0.15).lpf(2000).gain(0.3)' },
]

export interface StrudelTrackSpec {
  id: string
  title: string
  level: number
  demo?: boolean
  bpm: number
  cps: number
  durationSec: number
  renderLimit: number
  maxChars: number
  maxLines: number
  description: string
  focus: string
  referenceCode: string
}

// Strip line/block comments and normalize whitespace when counting effective code budget.
export function stripStrudelComments(code: string) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

export function codeMetrics(code: string) {
  const stripped = stripStrudelComments(code)
  const nonEmptyLines = stripped
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const effectiveChars = stripped.replace(/\s+/g, '').length
  return {
    rawChars: code.length,
    effectiveChars,
    lines: nonEmptyLines.length,
  }
}

const forbiddenCodePatterns: [RegExp, string][] = [
  [/\b(?:window|globalThis|self|document|navigator|location|localStorage|sessionStorage)\b/, '禁止访问浏览器全局对象'],
  [/\b(?:AudioContext|OfflineAudioContext|AudioBuffer|AudioWorklet|ScriptProcessorNode|OscillatorNode)\b/, '禁止直接调用底层 Web Audio API，请只使用 Strudel 音乐模式接口'],
  [/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts)\b/, '禁止网络请求或动态加载'],
  [/\b(?:eval|Function|constructor|__proto__|prototype)\b/, '禁止使用动态代码执行或原型访问'],
  [/\b(?:import|export|require|process)\b/, '禁止模块导入导出或访问宿主进程'],
  [/\bsamples\s*\(/, '禁止加载外部采样包，请只使用评测内置音色库'],
  [/https?:\/\//i, '禁止在代码中包含外部 URL'],
  [/\b(?:Math\.random|Date|performance)\b/, '禁止非确定性时间或随机数调用'],
  [/\b(?:while|for)\s*\(/, '禁止手写循环语句，请使用 Strudel 模式组合子（stack/cat/fast/slow/every/euclid 等）'],
]

export function validateStrudelCode(
  code: string,
  limits: { maxChars: number; maxLines: number },
) {
  ensure(typeof code === 'string' && code.trim().length > 0, '代码不能为空')
  ensure(code.length <= 16384, '代码原文超过 16 KiB 上限')
  for (const [pattern, msg] of forbiddenCodePatterns) {
    ensure(!pattern.test(code), msg)
  }
  const metrics = codeMetrics(code)
  ensure(
    metrics.effectiveChars <= limits.maxChars,
    `有效字符数（去注释与空白）为 ${metrics.effectiveChars}，超出本题上限 ${limits.maxChars}`,
  )
  ensure(
    metrics.lines <= limits.maxLines,
    `有效代码行数为 ${metrics.lines}，超出本题上限 ${limits.maxLines}`,
  )
  return metrics
}

// Fast pure-Node syntax & event sanity check (consumes 0 render credits!)
core.setStringParser(mini)
const dslScope: Record<string, unknown> = { ...core, mini, m }
const allowedArgNames = Object.keys(dslScope).filter((k) => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k))
const allowedArgValues = allowedArgNames.map((k) => dslScope[k])

export function checkStrudelSyntax(code: string, durationSec: number, defaultCps: number) {
  let effectiveCps = defaultCps
  const setcps = (c: number) => {
    const n = Number(c)
    ensure(Number.isFinite(n) && n >= 0.1 && n <= 4, 'setcps 范围须在 0.1～4 之间')
    effectiveCps = n
  }
  const setcpm = (c: number) => setcps(Number(c) / 60)

  // Allow either a pure expression (e.g. stack(...)) or setcps/setcpm statements followed by a pattern expression.
  const trimmed = stripStrudelComments(code).trim()
  const lines = trimmed.split(/\r?\n/)
  const headerLines: string[] = []
  let exprStart = 0
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim()
    if (!l) {
      exprStart = i + 1
      continue
    }
    if (/^(?:setcps|setcpm)\s*\([^)]*\)\s*;?$/.test(l)) {
      headerLines.push(l)
      exprStart = i + 1
    } else {
      break
    }
  }
  const exprBody = lines.slice(exprStart).join('\n').trim()
  ensure(exprBody.length > 0, '代码必须包含返回的 Strudel Pattern 表达式')

  let pattern: unknown
  try {
    const wrapped = `"use strict";\n${headerLines.join('\n')}\nreturn (\n${exprBody}\n);`
    const fn = new Function(...allowedArgNames, 'setcps', 'setcpm', wrapped)
    pattern = fn(...allowedArgValues, setcps, setcpm)
  } catch (e) {
    throw new Error('Strudel 语法或执行错误：' + ((e as Error).message || String(e)))
  }

  ensure(
    !!pattern && typeof (pattern as { queryArc?: unknown }).queryArc === 'function',
    '代码最终必须返回一个 Strudel Pattern 对象（如 stack(...) / note(...) / s(...)）',
  )

  const totalCycles = durationSec * effectiveCps
  let haps: { hasOnset: () => boolean }[]
  try {
    haps = (pattern as { queryArc: (a: number, b: number) => { hasOnset: () => boolean }[] }).queryArc(
      0,
      totalCycles,
    )
  } catch (e) {
    throw new Error('Pattern 调度展开失败：' + ((e as Error).message || String(e)))
  }
  const onsets = haps.filter((h) => h.hasOnset()).length
  ensure(onsets > 0, '在曲目时长内未产生任何有效音符或打击事件')
  ensure(onsets <= 2000, `事件密度过高（${onsets} 次，上限 2000），请检查 fast/倍速参数`)
  return { effectiveCps, events: onsets }
}

export function soundsGuideMarkdown() {
  const groups: Record<StrudelSoundSpec['category'], string> = {
    drum: '打击乐（无需 note，直接 s("bd sd hh")）',
    instrument: '预置旋律乐器（配合 note("c4 e4 g4").s("...")）',
    synth: '基础合成器波形（配合 note(...).s("...") 与 .lpf()）',
    noise: '噪声源',
  }
  const sections = (Object.keys(groups) as StrudelSoundSpec['category'][]).map((cat) => {
    const rows = STRUDEL_SOUNDS.filter((s) => s.category === cat)
      .map((s) => `- \`${s.id}\`（${s.label}）：${s.description}。示例：\`${s.previewCode}\``)
      .join('\n')
    return `### ${groups[cat]}\n\n${rows}`
  })

  return `# Strudel 听音复现 · 离线音色与效果器说明书

本评测运行在**完全离线**的 Strudel 引擎中（采样率 ${STRUDEL_SAMPLE_RATE} Hz，立体声 16-bit PCM WAV）。所有曲目均只使用下方列出的内置音色与标准效果器，禁止加载外部 URL 或采样包。

你可以下载每个音色的 1 秒标准干声参考：\`GET $BASE/sounds/<音色名>.wav\`（例如 \`$BASE/sounds/bd.wav\`、\`$BASE/sounds/epiano.wav\`）。

${sections.join('\n\n')}

## 常用 Strudel 模式与效果器

- **速度设定**：可在代码开头写 \`setcpm(120/4)\` 或 \`setcps(0.5)\`（\`cps = BPM / 60 / 4\`，即 120 BPM 四拍一小节对应 \`cps = 0.5\`）。若省略则使用题目默认 \`cps\`。
- **多轨与结构**：\`stack(轨1, 轨2, ...)\`、\`cat(...)\` / \`"<a b c d>"\`、\`fast(n)\`、\`slow(n)\`、\`every(n, fn)\`、\`jux(fn)\`、\`rev()\`、欧几里得节奏 \`s("bd(3,8)")\`。
- **音高与和弦**：\`note("c3 eb3 g3")\`、同时发声和弦 \`note("[c3,eb3,g3]")\`、休止 \`~\`。
- **滤波与包络**：\`.lpf(hz)\`、\`.hpf(hz)\`、\`.lpq(q)\`、\`.attack(s)\`、\`.decay(s)\`、\`.sustain(0..1)\`、\`.release(s)\`、支持 LFO 调制如 \`.lpf(sine.range(350, 1800).slow(2))\`。
- **空间与混音**：\`.gain(0..1.2)\`、\`.pan(0..1)\`（0.5 居中）、\`.delay(0..1)\`、\`.delaytime(s)\`、\`.delayfeedback(0..0.9)\`、\`.room(0..1)\`、\`.roomsize(1..8)\`。
`
}
