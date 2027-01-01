import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { digest, ensure } from '@llmbench/common'
import { isMazeQuestionNumber } from '@llmbench/engine/switchmaze/ids'
import { optionsSchema } from '@llmbench/model'
import { presetForTier, runHarnessCase } from 'web-harness'
import { createNodeSandbox } from 'web-harness/node'
import {
  createQuestionTask,
  materializeQuestion,
  questionSourceSchema,
  type Question,
  validateBlackbox,
} from '@llmbench/catalog'
import {
  questionConfigErrors,
  questionId,
  questionSetSchema,
  questionSummary,
  type QuestionCatalog,
  type QuestionSet,
  validateStaticFixtures,
} from '@llmbench/questions'
import {
  readStructure,
  structureFiles,
  structureIds,
  registerStructure,
  structureSource,
} from './structures.ts'
import { blackboxExample } from '@llmbench/blackbox'

const versions = z.record(
  questionId,
  z.strictObject({ version: z.int().positive(), contentHash: digest }),
)

function json(path: string, data: unknown) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
}
function names(dir: string) {
  if (!existsSync(dir)) return []
  ensure(!lstatSync(dir).isSymbolicLink(), '题库不允许符号链接 ' + dir)
  return readdirSync(dir)
    .filter((s) => !s.startsWith('.'))
    .sort()
}
function file(root: string, relative: string) {
  let path = root
  for (const part of relative.split('/')) {
    path = join(path, part)
    ensure(!lstatSync(path).isSymbolicLink(), '题库不允许符号链接 ' + path)
  }
  return readFileSync(path)
}
function yaml(root: string, path: string): unknown {
  return parse(file(root, path).toString('utf8'), { maxAliasCount: 0 })
}
export function published(contentDir: string) {
  const path = join(contentDir, 'question-versions.json')
  return existsSync(path)
    ? versions.parse(JSON.parse(file(contentDir, 'question-versions.json').toString('utf8')))
    : {}
}

export function questionFiles(contentDir: string, id: string) {
  const dir = join(contentDir, 'questions', questionId.parse(id))
  ensure(!isMazeQuestionNumber(Number(id.slice(1))), id + ' 为 Switch Maze 保留题号')
  ensure(!lstatSync(dir).isSymbolicLink(), '题库不允许符号链接 ' + dir)
  if (existsSync(join(dir, 'structure.json')))
    return structureFiles(id, readStructure(contentDir, id))
  const source = file(dir, 'question.yaml').toString('utf8')
  const definition = questionSourceSchema.parse(parse(source, { maxAliasCount: 0 }))
  ensure(
    definition.type !== 'blackbox' ||
      typeof definition.implementation === 'string' ||
      definition.implementation.type === 'custom',
    '源文件请使用自定义规则，不能直接写入编译结果',
  )
  ensure(definition.id === id, '目录应与题号一致')
  const prompt = file(dir, definition.prompt).toString('utf8')

  const grading =
    definition.type === 'static' ? file(dir, definition.grading.source).toString('utf8') : ''
  const fixtures = file(dir, 'fixtures.yaml').toString('utf8')
  return { source, prompt, grading, fixtures, definition, read: (path: string) => file(dir, path) }
}

async function readSource(files: ReturnType<typeof questionFiles>, output?: string) {
  const { definition, prompt, grading: raw, fixtures, read } = files
  const id = definition.id
  const grading = definition.type === 'static' ? parse(raw, { maxAliasCount: 0 }) : undefined
  const dest = output && definition.status === 'active' ? join(output, id) : undefined
  if (dest) mkdirSync(dest, { recursive: true })
  const q = await materializeQuestion(
    definition,
    prompt,
    grading,
    async (path) => {
      const data = read(path)
      if (dest) {
        mkdirSync(dirname(join(dest, path)), { recursive: true })
        writeFileSync(join(dest, path), data, { flag: 'wx' })
      }
      return data
    },
    createNodeSandbox(),
  )
  await validateQuestion(q, parse(fixtures, { maxAliasCount: 0 }))
  if (dest) {
    json(join(dest, 'question.json'), {
      definition:
        q.type === 'blackbox' ? { ...definition, implementation: q.implementation } : definition,
      prompt: q.prompt,
    })
    if (q.type === 'static') json(join(dest, 'grading.json'), grading)
  }
  return q
}

export async function validateQuestion(q: Question, fixtures: unknown) {
  const task = createQuestionTask(q)
  const session = task.createSession(presetForTier(q.recommended).capabilities)
  const tools = new Set(session.tools?.map((t) => t.name))
  for (const name of q.requirements?.tools ?? [])
    ensure(tools.has(name), '题目缺少专属工具 ' + name)
  if (q.type === 'static') validateStaticFixtures(q, fixtures)
  else await validateBlackbox(q, fixtures)
}

export async function readQuestions(contentDir: string, output?: string) {
  const questions: Question[] = []
  const byGeometry = new Map<string, string>()
  const previous = published(contentDir)
  const dir = join(contentDir, 'questions')
  const ids = names(dir).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
  for (const id of ids) {
    try {
      const files = questionFiles(contentDir, id)
      if ('geometry' in files) registerStructure(byGeometry, files.geometry, id)
      const q = await readSource(files, output)
      const old = previous[q.id]
      if (old)
        ensure(
          q.version > old.version ||
            (q.version === old.version && q.contentHash === old.contentHash),
          '题面、资源或作答规则已变化，请递增 version，上一版本为 ' + old.version,
        )
      questions.push(q)
    } catch (error) {
      throw new Error(id + ' · ' + (error instanceof Error ? error.message : '读取失败'), {
        cause: error,
      })
    }
  }
  const active = questions.filter((q) => q.status === 'active')
  const available = new Set(active.map((q) => q.id))
  const sets: QuestionSet[] = []
  const setDir = join(contentDir, 'question-sets')
  for (const name of names(setDir)) {
    const set = questionSetSchema.parse(yaml(setDir, name))
    ensure(name === set.id + '.yaml', '题组文件名应与 ID 一致 ' + name)
    for (const id of set.questions)
      ensure(available.has(id), set.title + ' 引用的题目不存在或已停用 ' + id)
    sets.push(set)
  }
  const structures = [...byGeometry.values()]
  if (structures.length) {
    ensure(!sets.some((s) => s.id === 'mrbench-all'), '结构题集合由题库自动生成')
    sets.push({ id: 'mrbench-all', title: 'MRBench 全部', questions: structures })
  }
  const catalog: QuestionCatalog = { questions: active.map(questionSummary), sets }
  if (output) {
    mkdirSync(output, { recursive: true })
    json(join(output, 'catalog.json'), catalog)
  }
  return { catalog, questions }
}

const staticExample = {
  fields: { answer: { type: 'integer' }, grading: { type: 'exact' } },
  prompt: '求 2 与 3 的和。',
  fixtures: {
    cases: [
      { answer: 5, score: 1 },
      { answer: 4, score: 0 },
      { answer: '错误格式', valid: false },
    ],
  },
}

export function nextQuestionId(contentDir: string, reserved: string[] = []) {
  const dir = join(contentDir, 'questions')
  const used = [...reserved, ...names(dir), ...Object.keys(published(contentDir))]
  let next = used.reduce((max, id) => Math.max(max, Number(questionId.parse(id).slice(1))), 0) + 1
  while (isMazeQuestionNumber(next)) next++
  return questionId.parse('Q' + String(next).padStart(4, '0'))
}
const customExample = {
  fields: {
    ...blackboxExample.fields,
    implementation: {
      type: 'custom',
      input: { type: 'integer', min: 0, max: 999 },
      output: 'integer',
      description: '输入 0 至 999 的整数。',
      examples: [
        { input: 0, output: 0 },
        { input: 9, output: 2 },
      ],
      seed: 123,
      solve: 'function solve(input) { return input % 7 }',
    },
  },
  prompt: blackboxExample.prompt,
  fixtures: {
    queries: [10],
    cases: [
      { answer: { answers: [3, 0, 4, 6] }, score: 4 },
      { answer: { answers: [1, 1, 1, 1] }, score: 0 },
      { answer: { answers: [] }, valid: false },
    ],
  },
}

export function questionTemplate(id: string, type: string, title: string) {
  ensure(['static', 'blackbox', 'custom'].includes(type), '仅支持 static、blackbox 和 custom')
  const example =
    type === 'static' ? staticExample : type === 'custom' ? customExample : blackboxExample
  const source = {
    id,
    version: 1,
    title,
    type: type === 'custom' ? 'blackbox' : type,
    status: 'draft',
    prompt: 'prompt.md',
    ...example.fields,
  }
  questionSourceSchema.parse(source)
  return {
    source: stringify(source),
    prompt: example.prompt + '\n',
    fixtures: stringify(example.fixtures),
    grading: type === 'static' ? stringify({ expected: 5 }) : '',
  }
}

export function newQuestion(contentDir: string, type = 'static', title = '新题目') {
  const dir = join(contentDir, 'questions'),
    id = nextQuestionId(contentDir)
  const folder = join(dir, id)
  const { source, prompt, fixtures, grading } = questionTemplate(id, type, title)
  mkdirSync(dir, { recursive: true })
  mkdirSync(folder)
  writeFileSync(join(folder, 'question.yaml'), source)
  writeFileSync(join(folder, 'prompt.md'), prompt)
  writeFileSync(join(folder, 'fixtures.yaml'), fixtures)
  if (type === 'static') writeFileSync(join(folder, 'grading.yaml'), grading)
  return { id, folder }
}

export async function lockQuestionVersions(contentDir: string) {
  const { catalog } = await readQuestions(contentDir)
  const map = published(contentDir)
  for (const q of catalog.questions) map[q.id] = { version: q.version, contentHash: q.contentHash }
  const path = join(contentDir, 'question-versions.json')
  const temp = path + '.' + crypto.randomUUID()
  json(temp, map)
  renameSync(temp, path)
  return catalog.questions.length
}

export async function testQuestion(q: Question) {
  // Build a compatible offline test environment. A recommendation is only a
  // starting point (some capability combinations have no matching tier).
  const config = presetForTier(q.recommended)
  for (const key of q.requirements?.capabilities ?? []) config.capabilities[key] = true
  for (const key of q.restrictions?.capabilities ?? []) config.capabilities[key] = false
  if (!config.capabilities.checkpoint) config.submission.recoverOnTimeout = false
  if (config.capabilities.status && config.context.budgetFeedback === 'hidden')
    config.context.budgetFeedback = 'automatic'
  if (q.requirements?.submission) config.submission.mode = q.requirements.submission
  config.limits.maxTurns = Math.max(config.limits.maxTurns, q.requirements?.minTurns ?? 1)
  config.limits.timeoutSeconds = Math.min(
    config.limits.timeoutSeconds,
    q.restrictions?.maxSeconds ?? Infinity,
  )
  const errors = questionConfigErrors(q, config)
  ensure(!errors.length, errors.join('，'))
  const result = await runHarnessCase(createQuestionTask(q), config, {
    mode: 'demo',
    options: optionsSchema.parse({ model: 'demo' }),
    signal: new AbortController().signal,
    sandbox: createNodeSandbox(),
  })
  ensure(
    result.grade?.passed && result.selfTest?.passed,
    q.id + ' 验证失败 ' + (result.error ?? result.gradingError ?? result.grade?.summary ?? ''),
  )

  return result
}

export function structureDraft(id: string, raw: string) {
  return structureFiles(questionId.parse(id), structureSource(raw))
}

export function checkStructure(contentDir: string, raw: string, replace?: string) {
  const {
    family: { source },
    geometry,
  } = structureSource(raw)
  const structures = structureIds(contentDir)
  if (replace !== undefined)
    ensure(structures.includes(questionId.parse(replace)), '只能更新已存在的结构题')
  for (const id of structures) {
    const existing = readStructure(contentDir, id)
    if (replace === id)
      ensure(
        source.revision >
          Math.max(existing.family.source.revision, published(contentDir)[id]?.version ?? 0),
        '更新已有题目请递增结构版本',
      )
    else ensure(existing.geometry !== geometry, '已收录该结构 ' + id)
  }
  return source
}

export function importStructure(contentDir: string, path: string, replace?: string) {
  const raw = readFileSync(path, 'utf8')
  const source = checkStructure(contentDir, raw, replace)
  const id = replace ?? nextQuestionId(contentDir)
  structureDraft(id, raw)
  const folder = join(contentDir, 'questions', id)
  const file = join(folder, 'structure.json')
  if (replace === undefined) {
    mkdirSync(dirname(folder), { recursive: true })
    mkdirSync(folder)
    json(file, source)
  } else {
    const tmp = file + '.' + crypto.randomUUID()
    json(tmp, source)
    renameSync(tmp, file)
  }
  return { id, folder }
}
