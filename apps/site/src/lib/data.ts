import type {
  AdditionalPrompt,
  Execution,
  JudgeMeta,
  RecordedUsage,
} from '@llmbench/publishing/run'
import type { MetricsSpec, MetricsResult } from '@llmbench/publishing/build'
import type { SwitchRunData, SwitchRunSummary } from '@llmbench/publishing/switchrun'
import type { StrudelEarData, StrudelRunSummary } from '@llmbench/publishing/strudel-ear'
import type { usage } from '@llmbench/engine/score'
import type { Maze, MazeResult, MazeSummary } from '@llmbench/engine/types'
import type { HastNode } from 'satteri'
import type { PokerSummary } from '@llmbench/poker'

export type { MetricsSpec, MetricsResult, JudgeMeta }

export type Protocol = 'external' | 'strict' | 'checkpoint'
export interface Suite {
  modality?: 'png' | 'dsl' | 'both'
  id: string
  title: string
  hash: string
  ids: string[]
}
interface RunBase {
  maze?: MazeSummary
  config?: import('@llmbench/model').Options
  local?: ScoredRun
  ids?: string[]
  id: string
  model: string
  name: string
  date: string
  example: boolean
  reference?: boolean
  tool?: string
  effort?: string
  judge?: JudgeMeta
  suite: string
  timeout_seconds?: number
  total?: number
  correct?: number
  valid?: number
}
export type ExternalRun = RunBase & {
  protocol: 'external'
  poker?: PokerSummary & { labels?: Record<string, string> }
  switchrun?: SwitchRunSummary
  strudelEar?: StrudelRunSummary
  metrics?: Record<string, number>
  usage?: RecordedUsage
  execution?: Execution
}
export type Run =
  | ExternalRun
  | (RunBase & {
      protocol: 'strict' | 'checkpoint'
      usage?: ReturnType<typeof usage>
    })
export interface ReviewData {
  review?: string
  reviewTree?: HastNode
}
export const categories = {
  formal: {
    title: '正式测试',
    description: '按统一标准自动评分，比较模型在特定能力上的表现。',
    featured: 'switchmaze',
    tone: 'teal',
  },
  fun: {
    title: '趣味测试',
    description: '从游戏策略、三维建模到听音复现，看看不同模型如何解题和创作。',
    featured: 'poker-rogue',
    tone: 'warm',
  },
}
export type Category = keyof typeof categories
export const categoryIds = Object.keys(categories) as Category[]
export interface Benchmark {
  puzzleHashes?: Record<string, string>
  id: string
  title: string
  topic: string
  category: Category
  description: string
  method: string
  sources?: { title: string; url: string }[]
  cover: boolean
  dataset: string
  hash: string
  execution: 'browser' | 'external'
  scoring:
    | 'exact'
    | 'manual'
    | 'mrbench'
    | 'switchmaze'
    | 'poker-rogue'
    | 'poker-challenge'
    | 'switchrun'
    | 'blackbox'
    | 'strudel-ear'
    | 'metrics'
  switchrun?: SwitchRunData['info']
  strudelEar?: StrudelEarData
  metrics?: MetricsSpec
  poker?: {
    baselines: { id: 'greedy' | 'random'; stats: PokerSummary }[]
    labels: Record<string, string>
  }
  runs: Run[]
  structures?: { id: string; title: string; tags: string[]; hash: string }[]
  suites: Suite[]
  count: number
}
export interface Catalog {
  version: 1
  scorer: string
  modelNames: Record<string, string>
  benchmarks: Benchmark[]
}
export interface Item {
  tags?: string[]
  maze?: Maze
  id: string
  title?: string
  ability?: string
  difficulty?: string
  variant?: string
  type: string
  modality?: string
  pairId?: string
  prompt: string
  image?: string
  images?: { file: string; title: string; hash: string }[]
  answer: string | string[] | null
}
export interface Answer {
  parts?: Record<string, boolean>
  difference?: string
  maze?: MazeResult
  seconds: number
  valid: boolean
  correct: boolean
  status: string
  predicted?: string[]
  response: string | null
  iou?: number
  recovered?: boolean
  checkpoints?: {
    answer: string | null
    elapsed_seconds: number
    correct?: boolean
    valid?: boolean
  }[]
}
export interface ScoredRun extends ReviewData {
  maze?: MazeSummary
  results: Record<string, Answer>
  checkpoint?: {
    budget_curve: { seconds: number; correct: number; accuracy: number }[]
    checkpoint_coverage: number
    first_answer_seconds: number | null
  }
}
export interface Work extends ReviewData {
  additional_prompts?: AdditionalPrompt[]
  results: Record<string, { html: string }>
}
export const base = (import.meta.env?.BASE_URL ?? '/llmbench/').replace(/\/?$/, '/')
export const benchUrl = (id: string) => base + 'benchmarks/' + id + '/'
export const assets = (b: Benchmark, path: string) => base + 'data/' + b.id + '/' + path
export const publishedResults = (list: Benchmark[]) =>
  list.flatMap((b) => b.runs.filter((r) => !r.example && !r.reference).map((r) => ({ b, r })))
export async function load<T>(url: string): Promise<T> {
  const response = await fetch(url)
  if (!response.ok) throw new Error('读取评测文件失败 ' + response.status)
  return response.json()
}
export const runData = <T>(b: Benchmark, id: string) => load<T>(assets(b, 'runs/' + id + '.json'))
export const pct = (value: number, total = 1) =>
  total ? ((100 * value) / total).toFixed(1).replace(/\.0$/, '') + '%' : '—'
export function formatMetric(value: number, col: MetricsSpec['columns'][number]) {
  if (col.format === 'percent') return pct(value, value <= 1 ? 1 : 100)
  if (col.format === 'duration') return sec(value)
  const text = Number.isInteger(value) ? fmt(value) : value.toFixed(2).replace(/\.?0+$/, '')
  return col.unit ? text + ' ' + col.unit : text
}
export function runResult(r: Run, short = false, b?: Benchmark) {
  if (r.protocol === 'external' && r.switchrun) {
    const { private: hidden, public: open } = r.switchrun
    return [`保密 ${hidden.solved}/${hidden.total}`, `公开 ${open.solved}/${open.total}`].join(
      short ? '\n' : ' · ',
    )
  }
  if (r.protocol === 'external' && r.poker) return '通关率 ' + pct(r.poker.wins, r.poker.count)
  if (r.protocol === 'external' && r.strudelEar)
    return (short ? '' : '还原度 ') + r.strudelEar.total.toFixed(1) + ' 分'
  if (r.protocol === 'external' && r.metrics) {
    const col = b?.metrics?.columns.find((c) => c.key === b.metrics?.primary)
    if (col && Object.hasOwn(r.metrics, col.key))
      return (short ? '' : col.label + ' ') + formatMetric(r.metrics[col.key], col)
    const [first] = Object.entries(r.metrics)
    if (first) return `${first[0]} ${first[1]}`
  }
  if (r.maze)
    return (short ? '' : '均分 ') + r.maze.average.toFixed(2) + ' 分 · ' + r.maze.passed + '/' + r.maze.total
  if (r.total) return short ? pct(r.correct!, r.total) : r.correct + ' / ' + r.total + ' 正确'
  return short ? '作品' : '查看作品'
}
export const protocolName = { strict: 'Strict', checkpoint: 'Checkpoint', external: '外部执行' }
export const fmt = (val: number) => val.toLocaleString('zh-CN')
export const sec = (n: number) => n.toFixed(1) + ' s'
export const names: Record<string, string> = {
  combined: '综合三问',
  color: '颜色识别',
  count: '方块计数',
  adjacency: '相邻判断',
  distance: '路径距离',
  topology: '拓扑计数',
  direction: '方向辨别',
  rotation: '心理旋转',
  chirality: '镜像辨别',
  discrimination: '近似辨别',
  reconstruct: '结构重建',
  easy: '简单',
  medium: '中等',
  hard: '困难',
  expert: '专家',
  correct: '正确',
  exact_match: '完全一致',
  incorrect: '错误',
  api_error: '接口错误',
  timeout: '超时',
  geometry_error: '几何错误',
  empty_response: '空回答',
  structural_mismatch: '结构不符',
  mirror_error: '镜像错误',
  syntax_error: '格式错误',
  ambiguous_answer: '答案有歧义',
  truncated: '截断',
  tool_call: '工具调用违规',
}
export const label = (s: string) => (Object.hasOwn(names, s) ? names[s] : s)
export function download(file: string, text: string, type = 'application/json') {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.download = file
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
