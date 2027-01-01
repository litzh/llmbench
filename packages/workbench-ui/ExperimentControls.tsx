import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Download, FileArchive, FileSpreadsheet, Upload } from 'lucide-react'
import type { HarnessScenario, HarnessConfig } from 'web-harness'
import type { Experiments, ExportOptions, ImportReport } from './experimentTypes.ts'
import { Dialog } from 'web-harness/ui/Dialog'
import { TaskPreview } from 'web-harness/ui/ManualDriver'

export const problem = (error: unknown) =>
  error instanceof Error ? error.message : '操作失败，请重试。'
export const pct = (value: number | undefined) =>
  value == null ? '—' : Number((value * 100).toFixed(1)) + '%'
export const timestamp = (ms: number) => new Date(ms).toLocaleString('zh-CN', { hour12: false })

export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  async function act(fn: () => Promise<void> | void) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(problem(e))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return { busy, error, act, clear: () => setError('') }
}

export function SaveDialog({
  title,
  initial,
  save,
  close,
}: {
  title: string
  initial: string
  save: (name: string) => Promise<void>
  close: () => void
}) {
  const [name, setName] = useState(initial)
  const { act, busy, error } = useAction()
  return (
    <Dialog title={title} close={() => !busy && close()}>
      <form
        className="wh-ex-stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim())
            void act(async () => {
              await save(name.trim())
              close()
            })
        }}
      >
        <label>
          名称
          <input
            className="wh-ex-grow"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </label>
        {error && (
          <p className="wh-alert bad" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={!name.trim() || busy}>
          保存
        </button>
      </form>
    </Dialog>
  )
}

export function QuestionPreview({
  ex,
  id,
  config,
  close,
  select,
}: {
  ex: Experiments
  id: string
  config: HarnessConfig
  close: () => void
  select?: (manual: boolean) => void
}) {
  const [scenario, setScenario] = useState<HarnessScenario>()
  const [error, setError] = useState('')
  const question = ex.catalog?.questions.find((q) => q.id === id)
  const link = ex.benchmarkLink?.(question?.source)
  useEffect(() => {
    let current = true
    ex.preview(id)
      .then((r) => current && setScenario(r))
      .catch((e) => current && setError(problem(e)))
    return () => {
      current = false
    }
  }, [id])
  return (
    <Dialog kind="wide" title={id + ' · ' + (question?.title ?? '题目预览')} close={close}>
      <div className="wh-ex-stack">
        {question && (
          <div className="wh-tags">
            <span className="wh-tag">版本 {question.version}</span>
            <span className="wh-tag">推荐 {question.recommended}</span>
            {question.requirements?.minTurns && (
              <span className="wh-tag">至少 {question.requirements.minTurns} 轮</span>
            )}
            {question.tags.map((tag) => (
              <span key={tag} className="wh-tag">
                {tag}
              </span>
            ))}
            {link && (
              <a className="wh-ex-benchmark" href={link} target="_blank" rel="noopener noreferrer">
                打开专项评测 <ArrowUpRight size={15} />
              </a>
            )}
          </div>
        )}
        {error ? (
          <p role="alert" className="wh-alert bad">
            {error}
          </p>
        ) : scenario ? (
          <>
            <h3>初始提示词与题面</h3>
            <TaskPreview expanded scenario={scenario} capabilities={config.capabilities} />
            {!!question?.requirements?.tools?.length && (
              <div className="wh-ex-actions">
                <strong>题目专用工具</strong>
                {question.requirements.tools.map((name) => (
                  <code className="wh-tag" key={name}>
                    {name}
                  </code>
                ))}
              </div>
            )}
          </>
        ) : (
          <p>正在加载题面…</p>
        )}
        {select && (
          <div className="wh-ex-actions">
            <button disabled={!scenario} onClick={() => select(true)}>
              手动试玩
            </button>
            <button disabled={!scenario} className="primary" onClick={() => select(false)}>
              只测这道题
            </button>
          </div>
        )}
      </div>
    </Dialog>
  )
}

export function ResultExport({
  ex,
  ids,
  close,
}: {
  ex: Experiments
  ids: string[]
  close: () => void
}) {
  const [options, setOptions] = useState<ExportOptions>({})
  const { act, busy, error } = useAction()
  return (
    <Dialog title="导出测试结果" close={() => !busy && close()}>
      <div className="wh-ex-stack">
        <h3>
          <FileArchive size={18} />
          已选 {ids.length} 次作答
        </h3>
        <p>ZIP 包含作答、配置、题目版本与复判证据。CSV 只包含成绩摘要。</p>
        {(
          [
            ['traces', '完整执行轨迹'],
            ['prompts', '系统提示词原文'],
            ['programs', '可选程序源码'],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={!!options[key]}
              onChange={(e) => setOptions({ ...options, [key]: e.target.checked })}
            />
            {label}
          </label>
        ))}
        <small className="wh-muted">
          完整轨迹可能含提示词、工具输出和附件，分享前请检查敏感内容。不附带程序源码时，含程序的作答会跳过轨迹导出，导入端无法复测程序。
        </small>
        {error && (
          <p role="alert" className="wh-alert bad">
            {error}
          </p>
        )}
        <div className="wh-ex-actions">
          <button disabled={busy} onClick={() => void act(() => ex.exportCsv(ids))}>
            <FileSpreadsheet size={16} />
            下载 CSV
          </button>
          <button
            disabled={busy}
            className="primary"
            onClick={() => void act(() => ex.exportZip(ids, options))}
          >
            <Download size={16} />
            下载 ZIP
          </button>
        </div>
      </div>
    </Dialog>
  )
}

export function ResultImport({
  ex,
  close,
  done,
}: {
  ex: Experiments
  close: () => void
  done: () => void
}) {
  const [report, setReport] = useState<ImportReport>()
  const { act, busy, error } = useAction()
  return (
    <Dialog title="导入测试结果" close={() => !busy && close()}>
      <div className="wh-ex-stack">
        <p>选择结果 ZIP，先核对记录和题目版本，再确认写入。重复项和冲突项不会覆盖已有作答。</p>
        <input
          aria-label="选择结果包"
          type="file"
          accept=".zip,application/zip"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            setReport(undefined)
            if (file) void act(async () => setReport(await ex.inspect(file)))
          }}
        />
        {busy && <p role="status">{report ? '正在导入…' : '正在校验与复判…'}</p>}
        {report && (
          <>
            <h3>导入报告 · {report.count} 条</h3>
            <div className="wh-tags">
              <span className="wh-tag">新增 {report.added}</span>
              <span className="wh-tag">重复 {report.duplicate}</span>
              <span className="wh-tag">冲突 {report.conflict}</span>
              <span className="wh-tag">版本不兼容 {report.incompatible}</span>
              <span className="wh-tag">评分差异 {report.mismatch}</span>
            </div>
            {!!report.issues.length && (
              <details open>
                <summary>详细报告</summary>
                {report.issues.map((issue, i) => (
                  <p key={i}>{issue}</p>
                ))}
              </details>
            )}
          </>
        )}
        {error && (
          <p className="wh-alert bad" role="alert">
            {error}
          </p>
        )}
        <button
          className="primary"
          disabled={busy || !report?.added}
          onClick={() =>
            void act(async () => {
              await ex.confirm()
              done()
            })
          }
        >
          <Upload size={16} />
          确认导入
        </button>
      </div>
    </Dialog>
  )
}
