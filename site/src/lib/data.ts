import type { AdditionalPrompt, Execution, RecordedUsage } from '../../../packages/cli/run.ts'
import type { SwitchRunData, SwitchRunSummary } from '../../../packages/cli/switchrun.ts'
import type { usage } from '../../../packages/engine/score.ts'
import type { HastNode } from 'satteri'
import type { PokerSummary } from '../../../packages/engine/poker.ts'

export type Protocol = 'external' | 'strict' | 'checkpoint'
export interface Suite {
  id: string
  title: string
  hash: string
  ids: string[]
}
interface RunBase {
  config?: import('../../../packages/engine/types.ts').Options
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
    title: '正式评测',
    description: '按统一标准自动评分，比较模型在特定能力上的表现。',
    featured: 'switchrun',
    tone: 'teal',
  },
  fun: {
    title: '趣味评测',
    description: '从游戏策略到三维建模，看看不同模型如何解题和创作。',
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
  scoring: 'exact' | 'manual' | 'mrbench' | 'poker-rogue' | 'switchrun' | 'blackbox'
  switchrun?: SwitchRunData['info']
  poker?: {
    baselines: { id: 'greedy' | 'random'; stats: PokerSummary }[]
    labels: Record<string, string>
  }
  runs: Run[]
  suites: Suite[]
  count: number
}
export interface Catalog {
  version: 2
  scorer: string
  modelNames: Record<string, string>
  benchmarks: Benchmark[]
}
export interface Item {
  id: string
  title?: string
  ability?: string
  difficulty?: string
  variant?: string
  type: string
  modality?: string
  prompt: string
  image?: string
  images?: { file: string; title: string; hash: string }[]
  answer: string | string[] | null
}
export interface Answer {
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
export const base = import.meta.env.BASE_URL.replace(/\/?$/, '/')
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
export function runResult(r: Run, short = false) {
  if (r.protocol === 'external' && r.switchrun) {
    const { private: hidden, public: open } = r.switchrun
    return [`保密 ${hidden.solved}/${hidden.total}`, `公开 ${open.solved}/${open.total}`].join(short ? '\n' : ' · ')
  }
  if (r.protocol === 'external' && r.poker) return '通关率 ' + pct(r.poker.wins, r.poker.count)
  if (r.total) return short ? pct(r.correct!, r.total) : r.correct + ' / ' + r.total + ' 正确'
  return short ? '作品' : '查看作品'
}
export const protocolName = { strict: 'Strict', checkpoint: 'Checkpoint', external: '外部执行' }
export const fmt = (val: number) => val.toLocaleString('zh-CN')
export const sec = (n: number) => n.toFixed(1) + ' s'
export const names: Record<string, string> = {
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
