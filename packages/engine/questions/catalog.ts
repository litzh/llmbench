import { canonical, ensure, sha } from '@llmbench/common'
import { blackboxFingerprint, blackboxRequirements, blackboxGraderVersion } from './blackbox.ts'
import { validateStatic } from './static.ts'
import { compileRule } from './custom-rule.ts'
import type { JsSandboxExecutor } from '@llmbench/harness'
import {
  gradingSchema,
  questionId,
  questionSourceSchema,
  questionSummarySchema,
  type Asset,
  type BlackboxQuestion,
  type LoadedAsset,
  type Question,
  type QuestionSource,
  type QuestionSummary,
  type StaticQuestion,
} from './types.ts'

type Read = (path: string) => Promise<Uint8Array>
const decoder = new TextDecoder('utf-8', { fatal: true })

async function loadAsset(asset: Asset, read: Read): Promise<LoadedAsset> {
  const bytes = await read(asset.path)
  ensure(
    bytes.length && bytes.length <= 8 * 1024 * 1024,
    '附件应为 1 字节到 8 MiB 之间 ' + asset.path,
  )
  const hash = await sha(bytes)
  if (asset.type === 'text') return { ...asset, hash, data: decoder.decode(bytes) }
  const starts = (...header: number[]) => header.every((byte, i) => bytes[i] === byte)
  const mimeType = starts(137, 80, 78, 71, 13, 10, 26, 10)
    ? 'image/png'
    : starts(255, 216, 255)
      ? 'image/jpeg'
      : starts(82, 73, 70, 70) && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
        ? 'image/webp'
        : undefined
  ensure(mimeType, '图片仅支持 PNG、JPEG 和 WebP，文件头不符 ' + asset.path)
  const chunks = []
  for (let i = 0; i < bytes.length; i += 8192)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  return { ...asset, hash, mimeType, data: btoa(chunks.join('')) }
}

const summaryFields = questionSummarySchema.strip()
export function questionSummary(q: Question): QuestionSummary {
  return summaryFields.parse(q)
}

// The CLI and browser use this single materializer. Never use a version or a
// precomputed digest from an imported attempt to reconstruct the grading rules.
export async function materializeQuestion(
  spec: QuestionSource,
  text: string,
  grading: unknown,
  read: Read,
  sandbox?: JsSandboxExecutor,
): Promise<Question> {
  const prompt = text.replaceAll('\r\n', '\n').trim()
  ensure(prompt, '题面为空')
  const common = { prompt, contentHash: '', gradingHash: '', hasImages: false }
  let q: Question, content: unknown
  if (spec.type === 'static') {
    const assets = await Promise.all(spec.assets.map((a) => loadAsset(a, read)))
    const capabilities = new Set(spec.requirements?.capabilities)
    const workspace = assets.some((a) => a.delivery === 'workspace')
    const javascript = assets.some((a) => a.delivery === 'javascript')
    if (workspace) capabilities.add('workspace')
    if (javascript) capabilities.add('javascript')
    const config = { type: spec.grading.type, ...gradingSchema.parse(grading) }
    q = {
      ...spec,
      ...common,
      assets,
      grading: config,
      hasImages: assets.some(
        (a) => a.type === 'image' && (a.delivery === 'model' || a.delivery === 'both'),
      ),
      recommended:
        spec.recommended ??
        (capabilities.has('workspace') ? 'L4' : capabilities.has('javascript') ? 'L3' : 'L0'),
      requirements: capabilities.size
        ? {
            ...spec.requirements,
            ...(workspace || javascript
              ? { minTurns: Math.max(2, spec.requirements?.minTurns ?? 0) }
              : {}),
            capabilities: [...capabilities],
          }
        : spec.requirements,
    } satisfies StaticQuestion
    validateStatic(q)
    content = { template: 1, answer: q.answer, assets: assets.map(({ data: _, ...meta }) => meta) }
    q.gradingHash = await sha({ version: 1, config })
  } else {
    let implementation = spec.implementation
    if (typeof implementation !== 'string' && implementation.type === 'custom') {
      ensure(sandbox, '请在本地控制台或 CLI 中编译自定义规则')
      implementation = await compileRule(implementation, sandbox)
    }
    q = {
      ...spec,
      ...common,
      implementation,
      recommended: spec.recommended ?? 'L3',
      requirements: blackboxRequirements(spec),
      minQueries: spec.exploration.minQueries,
    } satisfies BlackboxQuestion
    content = blackboxFingerprint(q)
    q.gradingHash = await sha({
      version: blackboxGraderVersion,
      program: q.program,
      paper: q.paper,
    })
  }
  const { description: _, ...requirements } = q.requirements ?? {}
  ensure(
    !requirements.capabilities?.some((c) => q.restrictions?.capabilities?.includes(c)),
    '必需能力与禁止能力冲突',
  )
  q.contentHash = await sha({
    type: q.type,
    prompt,
    requirements,
    restrictions: q.restrictions,
    content,
  })
  return q
}

// read is scoped to data/questions/. The catalog contains no answer keys or image data.
export async function loadQuestion(summary: QuestionSummary, read: Read): Promise<Question> {
  const root = questionId.parse(summary.id) + '/'
  const json = async (path: string) => JSON.parse(decoder.decode(await read(root + path)))
  const { definition, prompt } = await json('question.json')
  const spec = questionSourceSchema.parse(definition)
  const grading = spec.type === 'static' ? await json('grading.json') : undefined
  const q = await materializeQuestion(spec, prompt, grading, (path) => read(root + path))
  ensure(
    canonical(summary) === canonical(questionSummary(q)),
    summary.id + ' 题目版本、附件或评分配置摘要不一致，请刷新题库',
  )
  return q
}
