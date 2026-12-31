import { lazy, Suspense, useEffect, useState, useRef } from 'react'
import type { Family } from 'rotation/family'
import {
  ArrowLeft,
  FilePlus2,
  Boxes,
  Copy,
  Save,
  Trash2,
  Check,
  Play,
  Upload,
  Pencil,
} from 'lucide-react'
import { parse, stringify } from 'yaml'
import { diffLines } from 'diff'
import type { WorkshopDraft } from '@llmbench/local/workshop'
import { blackboxRules, questionSourceSchema, type QuestionSource } from '@llmbench/catalog'
import type { QuestionGrade, QuestionSummary } from '@llmbench/questions'
import type { TaskInput } from 'web-harness'
import './workshop.css'
const StructureEditor = lazy(() => import('./StructureEditor.tsx'))

type Call = <T>(action: string, payload?: unknown) => Promise<T>
type DraftRef = Pick<WorkshopDraft, 'id' | 'revision' | 'title' | 'questionId' | 'updated'>
type Index = { drafts: DraftRef[]; questions: QuestionSummary[] }
type Preview = {
  question: QuestionSummary
  input: TaskInput & { files: string[]; scripts: string[]; tools?: string[] }
  review?: {
    token: string
    minimum: number
    previous?: QuestionSummary
    changes: string[]
    diff?: { key: string; before: string; after: string; truncated: boolean }[]
    impact: { compatible: number; regrade: number; historical: number }
  }
  demo?: QuestionGrade
}
type Trial = { grade?: QuestionGrade; tests?: unknown[]; log?: unknown[]; expected?: unknown }
type Tab = '题面与附件' | '答案与规则' | '校验用例' | '源文件'
const message = (e: unknown) => (e instanceof Error ? e.message : '操作失败')
const refOf = ({ id, revision }: DraftRef) => ({ id, revision })
const parseYaml = (s: string) => parse(s, { maxAliasCount: 0 })
const labels: Record<string, string> = {
  source: '配置',
  prompt: '题面',
  grading: '评分',
  assets: '附件',
  fixtures: '用例',
  new: '新增题目',
}
function source(d: WorkshopDraft): QuestionSource | undefined {
  try {
    const spec = parseYaml(d.source)
    // Preserve whitespace while typing, especially trailing spaces in solve().
    // The service validates and normalizes the document on preview/check.
    const checked = questionSourceSchema.safeParse(spec)
    if (checked.success) {
      const q = checked.data
      q.title = spec.title
      q.tags = spec.tags ?? []
      if (q.type === 'blackbox') q.implementation = spec.implementation
      if (q.type === 'static') q.answer = spec.answer
      return q
    }
    if (!spec || typeof spec !== 'object' || !Array.isArray(spec.tags)) return
    if (
      spec.type === 'static' &&
      Array.isArray(spec.assets) &&
      spec.answer &&
      spec.grading &&
      checked.error.issues.every((issue) => ['too_small', 'too_big', 'custom'].includes(issue.code))
    )
      return spec as QuestionSource
    // Permit transient empty numbers/strings in a valid rule editor.
    if (spec.type === 'blackbox' && spec.implementation?.type === 'custom') {
      const validation = questionSourceSchema.safeParse({
        ...spec,
        title: '…',
        tags: [],
        implementation: { ...spec.implementation, description: '…', solve: '…' },
      })
      if (validation.success && validation.data.type === 'blackbox')
        return {
          ...validation.data,
          title: spec.title ?? '',
          tags: spec.tags,
          implementation: spec.implementation,
        }
    }
    if (
      spec.type === 'blackbox' &&
      checked.error.issues.every((issue) => ['too_small', 'too_big', 'custom'].includes(issue.code))
    )
      return spec as QuestionSource
  } catch {}
}
async function encode(file: File) {
  if (file.size > 8 * 1024 * 1024) throw Error('单个附件不能超过 8 MiB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}

function Editor({
  draft,
  tab,
  edit,
  fail,
}: {
  draft: WorkshopDraft
  tab: Tab
  edit: (diff: Partial<WorkshopDraft>) => void
  fail: (s: string) => void
}) {
  const q = source(draft)
  if (tab === '源文件' || !q)
    return (
      <>
        {!q && <p role="alert">题目配置格式不完整，请在下方修正。仍可保存草稿。</p>}
        <label>
          question.yaml
          <textarea
            rows={23}
            spellCheck={false}
            value={draft.source}
            onChange={(e) => edit({ source: e.target.value })}
          />
        </label>
        <small>可编辑答案嵌套结构、能力约束和公开样例。发布时状态统一设为 active。</small>
      </>
    )
  function change(properties: Record<string, unknown>, extra: Partial<WorkshopDraft> = {}) {
    edit({ ...extra, source: stringify({ ...q, ...properties }) })
  }
  if (tab === '题面与附件')
    return (
      <>
        <label>
          题目名称
          <input value={q.title} onChange={(e) => change({ title: e.target.value })} />
        </label>
        <div className="qw-fields">
          <label>
            版本
            <input
              type="number"
              min={1}
              value={q.version}
              onChange={(e) => change({ version: Number(e.target.value) })}
            />
          </label>
          <label>
            难度
            <select
              value={q.difficulty ?? ''}
              onChange={(e) => change({ difficulty: Number(e.target.value) || undefined })}
            >
              <option value="">未指定</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            推荐配置
            <select
              value={q.recommended ?? ''}
              onChange={(e) => change({ recommended: e.target.value || undefined })}
            >
              <option value="">自动</option>
              {['L0', 'L1', 'L2', 'L3', 'L4'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          标签，用逗号分隔
          <input
            value={q.tags.join(',')}
            onChange={(e) => change({ tags: e.target.value ? e.target.value.split(/[,，]/) : [] })}
          />
        </label>
        <label>
          题面 · Markdown
          <textarea
            rows={8}
            value={draft.prompt}
            onChange={(e) => edit({ prompt: e.target.value })}
          />
        </label>
        {q.type === 'static' && (
          <>
            <label>
              附件 · 单个文件最多 8 MiB
              <input
                type="file"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  const path = 'assets/' + file.name
                  if (q.assets.some((a) => a.path === path))
                    return fail('文件名已存在，请先移除同名附件')
                  if (!/^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*$/u.test(file.name))
                    return fail('文件名请使用文字、数字、下划线、短横线和扩展名')
                  void encode(file)
                    .then((data) =>
                      change(
                        {
                          assets: [
                            ...q.assets,
                            {
                              path,
                              type: file.type.startsWith('image/') ? 'image' : 'text',
                              delivery: 'model',
                            },
                          ],
                        },
                        { assets: { ...draft.assets, [path]: data } },
                      ),
                    )
                    .catch((e) => fail(message(e)))
                }}
              />
            </label>
            {q.assets.map((a, i) => (
              <div className="qw-row" key={a.path}>
                <small>{a.path}</small>
                <select
                  aria-label={a.path + ' 投递方式'}
                  value={a.delivery}
                  onChange={(e) =>
                    change({
                      assets: q.assets.map((item, n) =>
                        n === i ? { ...item, delivery: e.target.value } : item,
                      ),
                    })
                  }
                >
                  <option value="model">仅模型</option>
                  <option value="javascript">仅脚本</option>
                  <option value="both">模型和脚本</option>
                  <option value="workspace">只读工作区</option>
                </select>
                <button
                  aria-label={'移除 ' + a.path}
                  onClick={() => {
                    const assets = { ...draft.assets }
                    delete assets[a.path]
                    change({ assets: q.assets.filter((item) => item.path !== a.path) }, { assets })
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </>
        )}
      </>
    )
  if (tab === '校验用例')
    return (
      <>
        <p>
          {q.type === 'static'
            ? '至少填写一个满分用例和一个格式有效的错误答案。'
            : 'queries 列出领卷前的查询。请包含满分、零分和格式无效三类用例，可在右侧试玩核对试卷。'}
        </p>
        <label>
          fixtures.yaml
          <textarea
            spellCheck={false}
            rows={18}
            value={draft.fixtures}
            onChange={(e) => edit({ fixtures: e.target.value })}
          />
        </label>
      </>
    )
  if (q.type === 'static')
    return (
      <>
        <div className="qw-fields">
          <label>
            答案格式
            <select
              value={q.answer.type}
              onChange={(e) => {
                const type = e.target.value
                const answer =
                  type === 'choice'
                    ? { type, options: ['A', 'B'] }
                    : type === 'array'
                      ? { type, items: { type: 'integer' } }
                      : type === 'object'
                        ? { type, properties: { value: { type: 'integer' } } }
                        : { type }
                change({ answer })
              }}
            >
              {Object.entries({
                integer: '整数',
                number: '数值',
                bigint: '大整数字符串',
                string: '字符串',
                boolean: '布尔值',
                choice: '选择',
                array: '数组',
                object: '对象',
              }).map(([k, title]) => (
                <option key={k} value={k}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          <label>
            评分方式
            <select
              value={q.grading.type}
              onChange={(e) => change({ grading: { ...q.grading, type: e.target.value } })}
            >
              {Object.entries({
                exact: '精确匹配',
                numeric: '允许误差',
                sequence: '有序序列',
                set: '无序集合',
                structured: '逐字段检查',
                composite: '分项计分',
                voxlang: 'VoxLang 三维结构重合',
              }).map(([k, title]) => (
                <option key={k} value={k}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        </div>
        {q.answer.type === 'choice' && (
          <label>
            选项，每行一个
            <textarea
              value={q.answer.options.join('\n')}
              onChange={(e) =>
                change({ answer: { type: 'choice', options: e.target.value.split('\n') } })
              }
            />
          </label>
        )}
        <small>在「源文件」中可自定义嵌套数组和对象结构。当前交卷格式</small>
        <pre>{stringify(q.answer)}</pre>
        <label>
          标准答案与评分参数 · grading.yaml
          <textarea
            rows={8}
            spellCheck={false}
            value={draft.grading}
            onChange={(e) => edit({ grading: e.target.value })}
          />
        </label>
        <small>
          expected 为标准答案。数值评分可添加 absolute 和 relative，分项评分可添加 weights
          指定各项权重。
        </small>
      </>
    )
  const rule = q.implementation
  const update = (changes: Record<string, unknown>) =>
    change({ implementation: typeof rule === 'string' ? rule : { ...rule, ...changes } })
  return (
    <>
      <div className="qw-fields">
        {(['minQueries', 'maxQueries'] as const).map((key, i) => (
          <label key={key}>
            {i ? '最多查询' : '最少查询'}
            <input
              type="number"
              min={i}
              max={60}
              value={q.exploration[key]}
              onChange={(e) =>
                change({ exploration: { ...q.exploration, [key]: Number(e.target.value) } })
              }
            />
          </label>
        ))}
        <label>
          领卷后
          <select
            value={q.paper.policy}
            onChange={(e) => change({ paper: { ...q.paper, policy: e.target.value } })}
          >
            <option value="assisted">保留辅助工具</option>
            <option value="closed">关闭所有工具</option>
          </select>
        </label>
        {(['predictions', 'verification'] as const).map((key, i) => (
          <label key={key}>
            {i ? '程序复测数' : '预测数'}
            <input
              type="number"
              min={1}
              max={i ? 64 : 4}
              value={q.paper[key]}
              onChange={(e) => change({ paper: { ...q.paper, [key]: Number(e.target.value) } })}
            />
          </label>
        ))}
      </div>
      {typeof rule === 'string' ? (
        <label>
          内置规则
          <select value={rule} onChange={(e) => change({ implementation: e.target.value })}>
            {blackboxRules.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ) : (
        rule.type === 'custom' && (
          <>
            <label>
              查询工具描述
              <input
                value={rule.description}
                onChange={(e) => update({ description: e.target.value })}
              />
            </label>
            <div className="qw-fields">
              <label>
                输入类型
                <select
                  value={rule.input.type}
                  onChange={(e) =>
                    update({
                      input:
                        e.target.value === 'integer'
                          ? { type: 'integer', min: 0, max: 999 }
                          : { type: 'list', min: 0, max: 9, minLength: 1, maxLength: 3 },
                    })
                  }
                >
                  <option value="integer">整数</option>
                  <option value="list">整数数组</option>
                </select>
              </label>
              <label>
                输出类型
                <select value={rule.output} onChange={(e) => update({ output: e.target.value })}>
                  {Object.entries({
                    integer: '整数',
                    list: '整数数组',
                    boolean: '布尔值',
                    string: '字符串',
                  }).map(([k, title]) => (
                    <option key={k} value={k}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                随机种子
                <input
                  type="number"
                  min={0}
                  value={rule.seed}
                  onChange={(e) => update({ seed: Number(e.target.value) })}
                />
              </label>
              {Object.entries(rule.input)
                .filter(([key]) => key !== 'type')
                .map(([key, value]) => (
                  <label key={key}>
                    {
                      (
                        {
                          min: '最小值',
                          max: '最大值',
                          minLength: '最短长度',
                          maxLength: '最长长度',
                        } as Record<string, string>
                      )[key]
                    }
                    <input
                      type="number"
                      value={value}
                      onChange={(e) =>
                        update({ input: { ...rule.input, [key]: Number(e.target.value) } })
                      }
                    />
                  </label>
                ))}
            </div>
            <label>
              规则函数 · JavaScript
              <textarea
                rows={6}
                spellCheck={false}
                value={rule.solve}
                onChange={(e) => update({ solve: e.target.value })}
              />
            </label>
            <small>
              最多 8192 种输入。QuickJS 会按正序、倒序各执行一次。公开样例可在源文件的 examples
              中编辑。
            </small>
            <pre>{stringify(rule.examples)}</pre>
          </>
        )
      )}
    </>
  )
}

export default function WorkshopPanel({
  call,
  refresh,
  onDirty,
}: {
  call: Call
  refresh: () => void
  onDirty: (dirty: boolean) => void
}) {
  const [index, setIndex] = useState<Index>({ drafts: [], questions: [] })
  const [draft, setDraft] = useState<WorkshopDraft>()
  const [editingStructure, showStructure] = useState(false)
  const structure: Family | undefined = draft?.structure ? JSON.parse(draft.source) : undefined
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<Tab>('题面与附件')
  const [preview, setPreview] = useState<Preview>()
  const [queries, setQueries] = useState('[]')
  const [answer, setAnswer] = useState('')
  const [trial, setTrial] = useState<Trial>()
  const [search, setSearch] = useState('')
  const pane = useRef<HTMLDivElement>(null)
  async function work(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      setError(message(e))
      pane.current?.scrollTo(0, 0)
    } finally {
      setBusy(false)
    }
  }
  const reload = async () => setIndex(await call<Index>('list'))
  useEffect(() => {
    void work(reload)
  }, [])
  useEffect(() => {
    if (!dirty) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
    }
    onDirty(true)
    window.addEventListener('beforeunload', warn)
    return () => {
      onDirty(false)
      window.removeEventListener('beforeunload', warn)
    }
  }, [dirty, onDirty])
  function edit(diff: Partial<WorkshopDraft>) {
    setDraft((d) => d && { ...d, ...diff })
    setDirty(true)
    setPreview(undefined)
    setTrial(undefined)
    setNotice('')
    setError('')
  }
  async function save() {
    if (!draft) throw Error('未选择草稿')
    if (!dirty) return draft
    const { source, prompt, grading, fixtures, assets } = draft
    const saved = await call<WorkshopDraft>('save', {
      ...refOf(draft),
      files: { source, prompt, grading, fixtures, assets, structure: draft.structure },
    })
    setDraft(saved)
    setDirty(false)
    return saved
  }
  function open(action: string, payload: unknown) {
    void work(async () => {
      const d = await call<WorkshopDraft>(action, payload)
      setDraft(d)
      setDirty(false)
      setTab('题面与附件')
      setTrial(undefined)
      setAnswer('')
      setPreview(undefined)
      try {
        setQueries(JSON.stringify(parseYaml(d.fixtures)?.queries ?? []))
      } catch {
        setQueries('[]')
      }
      pane.current?.scrollTo(0, 0)
    })
  }
  function inspect(check = false) {
    void work(async () => {
      const saved = await save()
      setPreview(await call<Preview>(check ? 'check' : 'preview', refOf(saved)))
      if (check) pane.current?.scrollTo(0, 0)
    })
  }
  const review = preview?.review
  const allowed = review && preview && preview.question.version >= review.minimum
  return (
    <div className="qw-scroll" ref={pane}>
      {editingStructure && (
        <Suspense fallback={<small role="status">正在打开结构编辑器…</small>}>
          <StructureEditor
            source={structure}
            close={() => showStructure(false)}
            apply={(family) => {
              const source = JSON.stringify(family, null, 2) + '\n'
              showStructure(false)
              if (draft?.structure) edit({ source, title: family.title })
              else open('new', { type: 'structure', structure: source })
            }}
          />
        </Suspense>
      )}
      <fieldset className="qw-root" disabled={busy}>
        <div className="qw-row">
          {draft ? (
            <>
              <button
                aria-label="返回工坊"
                onClick={() =>
                  void work(async () => {
                    await save()
                    setDraft(undefined)
                    await reload()
                  })
                }
              >
                <ArrowLeft size={16} />
              </button>
              <h2>{draft.questionId}</h2>
              <small>{dirty ? '离开前请先保存' : '本地草稿'}</small>
              <span className="qw-space" />
              <button
                onClick={() =>
                  void work(async () => {
                    await save()
                    setNotice('草稿已保存在本地工作区。')
                  })
                }
              >
                <Save size={15} />
                保存草稿
              </button>
              <button onClick={() => inspect()}>
                <Play size={15} />
                预览
              </button>
              <button className="primary" onClick={() => inspect(true)}>
                <Check size={15} />
                验证并检查变更
              </button>
            </>
          ) : (
            <>
              <h2>新建题目</h2>
              <small>创建、试玩和验证均无需连接模型。</small>
            </>
          )}
        </div>
        {busy && <small role="status">处理中…</small>}
        {error && (
          <div className="qw-error" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="qw-note" role="status">
            {notice}
          </div>
        )}
        {!draft ? (
          <>
            <div className="qw-choices">
              <button onClick={() => showStructure(true)}>
                <Boxes size={21} />
                <span>
                  新建结构题<small>搭建目标、编辑选项或导入 Rotation 文件</small>
                </span>
              </button>
              <button onClick={() => open('new', { type: 'static' })}>
                <FilePlus2 size={21} />
                <span>
                  新建静态题<small>数值、选择、数组与结构化答案</small>
                </span>
              </button>
              <button onClick={() => open('new', { type: 'custom' })}>
                <Boxes size={21} />
                <span>
                  自定义黑盒<small>用 JavaScript 定义输入输出规律</small>
                </span>
              </button>
              <button onClick={() => open('new', { type: 'blackbox' })}>
                <Copy size={21} />
                <span>
                  内置黑盒<small>沿用已注册规则，调整探索额度</small>
                </span>
              </button>
            </div>
            <div className="qw-card">
              <h3>本地草稿 · {index.drafts.length}</h3>
              {!index.drafts.length && <small>草稿只保存在本机，确认发布后才会写入题库。</small>}
              {index.drafts.map((d) => (
                <div className="qw-row" key={d.id}>
                  <span>
                    {d.questionId} · {d.title}
                  </span>
                  <small>{new Date(d.updated).toLocaleString()}</small>
                  <span className="qw-space" />
                  <button onClick={() => open('open', refOf(d))}>继续编辑</button>
                  <button
                    aria-label={'删除草稿 ' + d.questionId}
                    onClick={() => {
                      if (window.confirm('删除此草稿？正式题目不受影响。'))
                        void work(async () => {
                          await call('remove', refOf(d))
                          await reload()
                        })
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
            <div className="qw-card">
              <div className="qw-row">
                <h3>已发布题目</h3>
                <span className="qw-space" />
                <input
                  aria-label="筛选已发布题目"
                  value={search}
                  placeholder="题号或名称"
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              {index.questions
                .filter((q) =>
                  [q.id, q.title, ...q.tags].join(' ').toLowerCase().includes(search.toLowerCase()),
                )
                .map((q) => (
                  <div className="qw-row" key={q.id}>
                    <span>
                      {q.id} · {q.title}
                    </span>
                    <small>
                      v{q.version} ·{' '}
                      {q.source?.startsWith('mrbench-structures/')
                        ? '结构题'
                        : q.type === 'static'
                          ? '静态题'
                          : '黑盒'}
                    </small>
                    <span className="qw-space" />
                    <button onClick={() => open('new', { type: 'edit', existing: q.id })}>
                      <Pencil size={15} />
                      编辑
                    </button>
                    <button onClick={() => open('new', { type: 'copy', existing: q.id })}>
                      <Copy size={15} />
                      复制为新题
                    </button>
                  </div>
                ))}
            </div>
          </>
        ) : (
          <>
            {review && preview && (
              <div className="qw-card qw-review">
                <div className="qw-row">
                  <h3>用例与离线交卷通过</h3>
                  <small>{preview.demo?.summary}</small>
                  <span className="qw-space" />
                  <button
                    className="primary"
                    disabled={!allowed}
                    onClick={() => {
                      if (
                        !window.confirm(
                          '确认写入 content/questions/' +
                            draft.questionId +
                            '、更新版本基线并重建静态题库？答案和黑盒映射会公开，系统不会自动提交 Git。',
                        )
                      )
                        return
                      void work(async () => {
                        await call('publish', {
                          ...refOf(draft),
                          confirm: true,
                          token: review.token,
                        })
                        setDraft(undefined)
                        setDirty(false)
                        refresh()
                        await reload()
                        setNotice(draft.questionId + ' 已写入题库并重建，工作区已备份。')
                      })
                    }}
                  >
                    <Upload size={15} />
                    发布到题库
                  </button>
                </div>
                <div>
                  {review.changes.map((s) => labels[s]).join('、') || '无文件变更'} ·{' '}
                  {review.previous ? 'v' + review.previous.version + ' → ' : ''}v
                  {preview.question.version}
                </div>
                <small>
                  题面摘要 {review.previous?.contentHash.slice(0, 8) ?? '新增'} →{' '}
                  {preview.question.contentHash.slice(0, 8)}　评分摘要{' '}
                  {review.previous?.gradingHash.slice(0, 8) ?? '新增'} →{' '}
                  {preview.question.gradingHash.slice(0, 8)}
                </small>
                <small>
                  本地作答中 {review.impact.compatible} 条兼容，{review.impact.regrade} 条待复判，
                  {review.impact.historical} 条仅保留历史。发布不会重写旧成绩。
                </small>
                {review.diff?.map((change) => (
                  <details key={change.key}>
                    <summary>
                      查看{labels[change.key]}变更{change.truncated ? '（前 4096 字符）' : ''}
                    </summary>
                    <pre>
                      {diffLines(change.before, change.after).map((part, i) => (
                        <span
                          key={i}
                          className={part.added ? 'qw-add' : part.removed ? 'qw-drop' : ''}
                        >
                          {part.value}
                        </span>
                      ))}
                    </pre>
                  </details>
                ))}
                {!allowed && (
                  <strong role="alert">
                    请在题面页将版本调整到 v{review.minimum} 或更高，再次验证。
                  </strong>
                )}
              </div>
            )}
            <div className="qw-grid">
              {structure ? (
                <div className="qw-card">
                  <div className="qw-row">
                    <h3>{structure.title}</h3>
                    <small>
                      v{structure.revision} · Lv.{structure.difficulty}
                    </small>
                    <span className="qw-space" />
                    <button onClick={() => showStructure(true)}>
                      <Pencil size={15} />
                      编辑立体结构
                    </button>
                  </div>
                  <small>标签　{structure.tags.join('、') || '无'}</small>
                  <p>
                    共 {Object.keys(structure.blocks).length}{' '}
                    个方块。计数、直角拐点、近似辨识等问题共用这一结构。
                  </p>
                  <small>
                    可在编辑器里调整标签、视角和选项，或导入、导出结构文件。复制为新题时需要改变目标形状。
                  </small>
                  <details>
                    <summary>查看结构源文件</summary>
                    <pre>{draft.source}</pre>
                  </details>
                </div>
              ) : (
                <div className="qw-card">
                  <div className="qw-row">
                    {(['题面与附件', '答案与规则', '校验用例', '源文件'] as const).map((t) => (
                      <button key={t} aria-pressed={t === tab} onClick={() => setTab(t)}>
                        {t}
                      </button>
                    ))}
                  </div>
                  <Editor draft={draft} tab={tab} edit={edit} fail={setError} />
                </div>
              )}
              <div className="qw-stack">
                <div className="qw-card">
                  <h3>参测者视图</h3>
                  {!preview ? (
                    <small>
                      点击预览，查看实际题面、可见附件和专属工具。预览与试玩会先保存草稿。
                    </small>
                  ) : (
                    <>
                      {preview.input.content.map((p, i) =>
                        p.type === 'text' ? (
                          <pre key={i}>{p.text}</pre>
                        ) : p.type === 'image' ? (
                          <img
                            key={i}
                            src={'data:' + p.mimeType + ';base64,' + p.data}
                            alt="题面图片"
                          />
                        ) : null,
                      )}
                      {preview.input.assets?.map((a) => (
                        <pre key={a.name}>{a.name + '\n' + a.content}</pre>
                      ))}
                      {!!preview.input.scripts.length && (
                        <small>脚本可读 · {preview.input.scripts.join('、')}</small>
                      )}
                      {!!preview.input.files.length && (
                        <small>只读工作区 · {preview.input.files.join('、')}</small>
                      )}
                      {preview.input.tools?.length ? (
                        <small>专属工具 · {preview.input.tools.join('、')}</small>
                      ) : null}
                    </>
                  )}
                </div>
                <div className="qw-card">
                  <h3>手动试玩</h3>
                  {source(draft)?.type === 'blackbox' && (
                    <label>
                      领卷前查询 · JSON 数组
                      <input
                        value={queries}
                        onChange={(e) => {
                          setQueries(e.target.value)
                          setTrial(undefined)
                        }}
                      />
                    </label>
                  )}
                  <label>
                    提交答案 · JSON
                    <textarea
                      rows={3}
                      value={answer}
                      onChange={(e) => {
                        setAnswer(e.target.value)
                        setTrial(undefined)
                      }}
                      placeholder={
                        structure
                          ? '{"count": 7, "bends": 2, "match": "A"}'
                          : source(draft)?.type === 'blackbox'
                            ? '留空可预览试卷与参考答案'
                            : '例如 5 或 "A"'
                      }
                    />
                  </label>
                  <button
                    onClick={() =>
                      void work(async () => {
                        const saved = await save()
                        if (!answer.trim() && source(saved)?.type !== 'blackbox')
                          throw Error('请先填写答案')
                        setTrial(
                          await call<Trial>('trial', {
                            ...refOf(saved),
                            queries: JSON.parse(queries),
                            answer: answer.trim() ? JSON.parse(answer) : undefined,
                          }),
                        )
                      })
                    }
                  >
                    运行试玩
                  </button>
                  {trial?.tests && (
                    <pre>
                      {stringify({
                        查询结果: trial.log,
                        试卷: trial.tests,
                        参考答案: trial.expected,
                      })}
                    </pre>
                  )}
                  {trial?.grade && (
                    <>
                      <b>
                        {trial.grade.summary} · {trial.grade.score}/{trial.grade.maxScore}
                      </b>
                      {trial.grade.checks.map((item, i) => (
                        <small key={i}>
                          {item.name} · {item.detail}
                        </small>
                      ))}
                    </>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </fieldset>
    </div>
  )
}
