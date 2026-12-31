import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { parse, parseDocument, stringify } from 'yaml'
import { z } from 'zod'
import { withBuildLock } from '@llmbench/publishing/lock'
import {
  checkStructure,
  nextQuestionId,
  published,
  questionFiles,
  questionTemplate,
  structureDraft,
  testQuestion,
  validateQuestion,
} from '@llmbench/publishing/questions'
import { ensure, canonical } from '@llmbench/common'
import {
  createQuestionTask,
  evaluateQuestion,
  materializeQuestion,
  questionSourceSchema,
  type Question,
  type QuestionSource,
  previewPaper,
} from '@llmbench/catalog'
import { questionId, questionSummary } from '@llmbench/questions'
import { sameQuestion } from '@llmbench/experiments'
import { createNodeSandbox } from 'web-harness/node'
import { presetForTier } from 'web-harness'
import type { Workspace } from './workspace.ts'

const fields = z.strictObject({
  structure: z.literal(true).optional(),
  source: z.string().max(256 * 1024),
  prompt: z.string().max(1024 * 1024),
  grading: z.string().max(1024 * 1024),
  fixtures: z.string().max(1024 * 1024),
  assets: z.record(z.string().max(160), z.base64().max(11184812)),
})
type Files = z.infer<typeof fields>
export interface WorkshopDraft extends Files {
  id: string
  revision: number
  questionId: string
  updated: number
  title: string
  originalHash?: string
}

const yaml = (s: string): unknown => parse(s, { maxAliasCount: 0 })
const digest = (files: Files) => createHash('sha256').update(canonical(files)).digest('hex')
const table = 'drafts'

// A structure draft persists only the author document. Generate all student
// materials again on preview, validation and publication.
function structureFields(source: string): Files {
  return { structure: true, source, prompt: '', grading: '', fixtures: '', assets: {} }
}

function readOriginal(content: string, id: string) {
  assertDirectory(content)
  assertDirectory(join(content, 'questions'))
  const files = questionFiles(content, id)
  if ('structure' in files) return structureFields(files.structure)
  const { source, prompt, grading, fixtures, definition, read } = files
  const assets =
    definition.type === 'static'
      ? Object.fromEntries(definition.assets.map((a) => [a.path, read(a.path).toString('base64')]))
      : {}
  return { source, prompt, grading, fixtures, assets }
}

async function compile(files: Files, id: string) {
  const generated = files.structure ? structureDraft(id, files.source) : undefined
  const spec = generated?.definition ?? questionSourceSchema.parse(yaml(files.source))
  ensure(spec.id === id, '草稿绑定题号 ' + id + '，请使用新建或复制分配新题号')
  ensure(
    spec.type === 'static' ||
      typeof spec.implementation === 'string' ||
      spec.implementation.type === 'custom',
    '请提供 solve(input) 脚本',
  )
  const grading = spec.type === 'static' ? yaml(generated?.grading ?? files.grading) : undefined
  const question = await materializeQuestion(
    spec,
    generated?.prompt ?? files.prompt,
    grading,
    async (path) => {
      if (generated) return generated.read(path)
      ensure(Object.hasOwn(files.assets, path), '缺少附件 ' + path)
      return Buffer.from(files.assets[path], 'base64')
    },
    createNodeSandbox(),
  )
  return { question, spec, fixtures: generated?.fixtures ?? files.fixtures }
}

function actualInput(q: Question) {
  const session = createQuestionTask(q).createSession(presetForTier(q.recommended).capabilities)
  return {
    content: session.input.content,
    assets: session.input.assets?.filter((a) => a.model),
    files: Object.keys(session.initialFiles ?? {}),
    scripts: session.input.assets?.filter((a) => a.javascript).map((a) => a.name),
    tools: session.tools?.map((t) => t.name),
  }
}

function assertDirectory(path: string) {
  if (existsSync(path)) ensure(lstatSync(path).isDirectory(), '目录不能是文件或符号链接 ' + path)
}

// Publish under the same lock as standalone builds. Leave unrelated files
// untouched, including any unreferenced assets the author keeps alongside a task.
function stage(folder: string, dest: string, files: Files, spec: QuestionSource) {
  const names = (q: QuestionSource) => [
    'question.yaml',
    'fixtures.yaml',
    q.prompt,
    ...(q.type === 'static' ? [q.grading.source, ...q.assets.map((a) => a.path)] : []),
  ]
  const planned = names(spec)
  ensure(
    new Set(planned.map((s) => s.normalize().toLowerCase())).size === planned.length,
    '题目文件路径重复',
  )
  if (existsSync(folder)) {
    for (const file of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
      const stat = lstatSync(join(folder, file))
      ensure(stat.isDirectory() || stat.isFile(), '题目目录内只允许普通文件和目录')
    }
    ensure(existsSync(join(folder, 'structure.json')) === !!files.structure, '不能更换题目来源')
    if (!files.structure) {
      const previous = questionSourceSchema.parse(
        yaml(readFileSync(join(folder, 'question.yaml'), 'utf8')),
      )
      const existing = new Set(names(previous))
      for (const name of planned)
        ensure(
          !existsSync(join(folder, name)) || existing.has(name),
          '目录中已有其他同名文件 ' + name,
        )
    }
    cpSync(folder, dest, { recursive: true })
  } else mkdirSync(dest)
  if (files.structure) {
    writeFileSync(join(dest, 'structure.json'), files.source)
    return
  }
  const doc = parseDocument(files.source)
  if (spec.status !== 'active') doc.set('status', 'active')
  writeFileSync(
    join(dest, 'question.yaml'),
    spec.status === 'active' ? files.source : doc.toString(),
  )
  const write = (path: string, value: string | Uint8Array) => {
    const target = join(dest, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, value)
  }
  write(spec.prompt, files.prompt)
  writeFileSync(join(dest, 'fixtures.yaml'), files.fixtures)
  if (spec.type === 'static') {
    write(spec.grading.source, files.grading)
    for (const a of spec.assets) write(a.path, Buffer.from(files.assets[a.path], 'base64'))
  }
}

export class Workshop {
  private db: Workspace
  private content: string
  private publishing = new Set<string>()
  constructor(db: Workspace) {
    this.db = db
    this.content = join(db.repo, 'content')
  }

  private current(id: string, revision: number) {
    const draft = this.db.get<WorkshopDraft>(table, id)
    ensure(draft && draft.revision === revision, '草稿已在另一窗口修改或发布，请重新打开')
    return draft
  }

  private save(
    meta: Pick<WorkshopDraft, 'id' | 'revision' | 'questionId' | 'originalHash'>,
    files: Files,
  ) {
    this.checkCredentials(files)
    const title = (() => {
      try {
        if (files.structure) return structureDraft(meta.questionId, files.source).definition.title
        return questionSourceSchema.parse(yaml(files.source)).title
      } catch {
        return '未完成的草稿'
      }
    })()
    const draft: WorkshopDraft = {
      ...meta,
      ...files,
      title,
      updated: Date.now(),
      revision: meta.revision + 1,
    }
    this.db.put(table, draft.id, draft)
    return draft
  }

  private checkCredentials(files: Files) {
    this.db.assertPublic(files)
    for (const value of Object.values(files.assets))
      this.db.assertPublic(Buffer.from(value, 'base64').toString('utf8'))
  }

  private impact(q: Question) {
    const { runs, rows } = this.db.library()
    const matching = new Set(
      runs.filter((run) => run.questions.some((ref) => sameQuestion(ref, q))).map((r) => r.id),
    )
    const relevant = rows.filter(
      (a) => a.questionId === q.id && ['submitted', 'zero'].includes(a.status),
    )
    const compatible = relevant.filter((a) => matching.has(a.runId))
    const regrade = compatible.filter(
      (a) => !a.evaluation?.graderVersion.endsWith('-' + q.gradingHash),
    )
    return {
      historical: relevant.length - compatible.length,
      compatible: compatible.length,
      regrade: regrade.length,
    }
  }

  private original(draft: WorkshopDraft) {
    const id = draft.questionId
    const dir = join(this.content, 'questions', id)
    const old = existsSync(dir) ? readOriginal(this.content, id) : undefined
    ensure(
      (old ? digest(old) : undefined) === draft.originalHash,
      '仓库题目已改动，请重新创建编辑草稿',
    )
    return old
  }

  private async review(draft: WorkshopDraft, q: Question) {
    const prior = this.original(draft)
    if (draft.structure) checkStructure(this.content, draft.source, prior ? q.id : undefined)
    const before = prior ? (await compile(prior, q.id)).question : undefined
    const baseline = published(this.content)[q.id]
    const version = Math.max(before?.version ?? 0, baseline?.version ?? 0)
    const minimum =
      version +
      Number(
        !version ||
          [before, baseline].some(
            (old) => old?.version === version && old.contentHash !== q.contentHash,
          ),
      )
    const changes = prior
      ? (['source', 'prompt', 'grading', 'fixtures', 'assets'] as const).filter(
          (k) => canonical(prior[k]) !== canonical(draft[k]),
        )
      : ['new']
    const diff = prior
      ? (['source', 'prompt', 'grading', 'fixtures'] as const)
          .filter((key) => prior[key] !== draft[key])
          .map((key) => ({
            key,
            before: prior[key].slice(0, 4096),
            after: draft[key].slice(0, 4096),
            truncated: Math.max(prior[key].length, draft[key].length) > 4096,
          }))
      : undefined
    return {
      previous: before ? questionSummary(before) : undefined,
      minimum,
      changes,
      diff,
      impact: this.impact(q),
      token: digest(fields.parse(pickFiles(draft))) + '.' + q.contentHash + '.' + q.gradingHash,
    }
  }

  private async publish(draft: WorkshopDraft, token: string) {
    const { db, content } = this
    const id = draft.questionId
    ensure(!this.publishing.has(draft.id), '此草稿正在发布')
    this.publishing.add(draft.id)
    try {
      return await withBuildLock(db.repo, async (rebuild) => {
        assertDirectory(content)
        const questions = join(content, 'questions')
        assertDirectory(questions)
        const { question: q, spec, fixtures } = await compile(draft, id)
        await validateQuestion(q, yaml(fixtures))
        await testQuestion(q)
        const review = await this.review(draft, q)
        ensure(token === review.token, '发布前请重新验证当前草稿')
        ensure(q.version >= review.minimum, '请递增版本至 v' + review.minimum)
        this.current(draft.id, draft.revision)
        this.original(draft)
        this.checkCredentials(draft)
        const locked = published(content)
        const backup = db.backup()
        const root = mkdtempSync(join(db.repo, '.generated', 'workshop-'))
        const original = join(root, 'previous')
        const next = join(root, 'next')
        const target = join(questions, id)
        const versions = join(content, 'question-versions.json')
        const previous = existsSync(versions) ? readFileSync(versions) : undefined
        let installed = false,
          changed = false,
          keep = false
        try {
          stage(target, next, draft, spec)
          locked[id] = { version: q.version, contentHash: q.contentHash }
          writeFileSync(join(root, 'versions.json'), JSON.stringify(locked, null, 2) + '\n')
          mkdirSync(questions, { recursive: true })
          if (existsSync(target)) renameSync(target, original)
          renameSync(next, target)
          installed = true
          renameSync(join(root, 'versions.json'), versions)
          changed = true
          await rebuild()
        } catch (error) {
          try {
            if (changed) {
              if (previous) writeFileSync(versions, previous)
              else rmSync(versions, { force: true })
            }
            if (installed) renameSync(target, next)
            if (existsSync(original)) renameSync(original, target)
          } catch {
            keep = true
            throw Error('自动回滚失败，已保留原始题目目录 ' + root, { cause: error })
          }
          throw error
        } finally {
          if (!keep) rmSync(root, { recursive: true, force: true })
        }
        db.invalidateQuestions()
        db.remove(table, draft.id)
        return { id, version: q.version, backup, ...(draft.structure && { structure: true }) }
      })
    } finally {
      this.publishing.delete(draft.id)
    }
  }

  async handle(action: string, payload: unknown) {
    if (action === 'list') {
      const drafts = this.db
        .list<WorkshopDraft>(table)
        .map(({ id, revision, questionId, title, updated }) => ({
          id,
          revision,
          questionId,
          title,
          updated,
        }))
      return { drafts, questions: (await this.db.questions()).catalog.questions }
    }
    if (action === 'new') {
      const { type, existing, structure } = z
        .strictObject({
          type: z.enum(['static', 'blackbox', 'custom', 'edit', 'copy', 'structure']),
          existing: questionId.optional(),
          structure: fields.shape.source.optional(),
        })
        .parse(payload)
      const reserved = this.db.list<WorkshopDraft>(table).map((d) => d.questionId)
      const id =
        type === 'edit' ? questionId.parse(existing) : nextQuestionId(this.content, reserved)
      let files: Files
      let originalHash: string | undefined
      if (type === 'edit' || type === 'copy') {
        files = readOriginal(this.content, questionId.parse(existing))
        if (type === 'edit') originalHash = digest(files)
        if (files.structure) {
          const family = JSON.parse(files.source)
          family.revision = type === 'copy' ? 1 : family.revision + 1
          if (type === 'copy') family.title = family.title.slice(0, 61) + ' 副本'
          files = structureFields(JSON.stringify(family, null, 2) + '\n')
        } else if (type === 'copy') {
          const spec = questionSourceSchema.parse(yaml(files.source))
          files.source = stringify({
            ...spec,
            id,
            title: spec.title + ' 副本',
            version: 1,
            status: 'draft',
          })
        }
      } else if (type === 'structure') {
        ensure(structure, '请先在 Rotation 编辑器中配置结构')
        structureDraft(id, structure)
        files = structureFields(structure)
      } else files = { ...questionTemplate(id, type, '新题目'), assets: {} }
      return this.save(
        {
          id: randomUUID(),
          revision: 0,
          questionId: id,
          originalHash,
        },
        files,
      )
    }
    const { id, revision } = z.object({ id: z.uuid(), revision: z.int().positive() }).parse(payload)
    const draft = this.current(id, revision)
    if (action === 'open') return draft
    ensure(!this.publishing.has(id), '此草稿正在发布')
    if (action === 'remove') {
      this.db.remove(table, id)
      return { removed: true }
    }
    if (action === 'save') {
      const files = z.object({ files: fields }).parse(payload).files
      ensure(files.structure === draft.structure, '不能更换题目来源')
      if (files.structure) {
        structureDraft(draft.questionId, files.source)
        return this.save(draft, structureFields(files.source))
      }
      return this.save(draft, files)
    }
    if (action === 'publish') {
      const { token } = z.object({ token: z.string(), confirm: z.literal(true) }).parse(payload)
      return this.publish(draft, token)
    }
    ensure(['preview', 'check', 'trial'].includes(action), '未知工坊操作')
    const { question: q, fixtures } = await compile(draft, draft.questionId)
    if (action === 'trial') {
      const { queries, answer } = z
        .object({ queries: z.array(z.json()).max(60).optional(), answer: z.json().optional() })
        .parse(payload)
      const paper = q.type === 'blackbox' ? previewPaper(q, queries) : undefined
      const grade =
        answer === undefined
          ? undefined
          : await evaluateQuestion(q, { answer, evidence: paper?.state }, createNodeSandbox())
      return {
        log: paper?.state.log,
        tests: paper?.state.paper?.tests,
        expected: paper?.expected,
        grade,
      }
    }
    const preview = { question: questionSummary(q), input: actualInput(q) }
    if (action === 'preview') return preview
    await validateQuestion(q, yaml(fixtures))
    const result = await testQuestion(q)
    return { ...preview, review: await this.review(draft, q), demo: result.grade }
  }
}

function pickFiles({ source, prompt, fixtures, grading, assets, structure }: Files): Files {
  return { source, prompt, fixtures, grading, assets, ...(structure && { structure }) }
}
