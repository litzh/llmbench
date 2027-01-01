import { useState } from 'react'
import { Download, RefreshCw, Upload } from 'lucide-react'
import {
  exportBackupZip,
  parseBackupBytes,
  planLibraryMerge,
  applyLibraryMerge,
  wrapHarnessRecord,
  type HarnessRunRecord,
  type ConflictStrategy,
  type MergePlan,
} from 'web-harness'
import { downloadBytes } from 'web-harness/ui/download'
import {
  inspectExperiments,
  mergedExperiment,
  progressLabel,
  unknownRevision,
  wrapExperiment,
} from '../../lib/localBackup'
import { base } from '../../lib/data'
import type { Library, Local } from '../../lib/local'
import type { HarnessStore } from 'web-harness/ui/browser'
import type { BrowserExperimentLibrary as Experiments } from '@llmbench/workbench-ui/experimentTypes'

function formatDate(ts: number) {
  if (!ts) return '从未'
  return new Date(ts).toLocaleString('zh-CN', { hour12: false })
}

export default function BackupPanel({
  lib,
  store,
  experiments,
  onImport,
}: {
  lib: Library
  store: HarnessStore
  experiments: Experiments
  onImport: () => void
}) {
  const [busy, setMerging] = useState(false)
  // Backup & merge state
  const [includeLocalInBackup, setIncludeLocalInBackup] = useState(true)
  const [preview, setPreview] = useState<Local[]>([])
  const [mergePlan, setMergePlan] = useState<MergePlan | null>(null)
  const [conflictStrategy, setConflictStrategy] = useState<ConflictStrategy>('keep_newer')
  const needsChoice = conflictStrategy === 'keep_newer' && mergePlan?.items.some(unknownRevision)
  const [backupNotice, setBackupNotice] = useState('')
  const [backupError, setBackupError] = useState('')
  const [extra, setExtra] = useState<Awaited<ReturnType<Experiments['inspectBackup']>>>()
  const hasQuestions = !!(
    experiments.sets.length ||
    experiments.plans.length ||
    experiments.rows.length
  )

  async function handleExportZip() {
    setBackupError('')
    setBackupNotice('')
    try {
      const harnessRuns = await store.loadAllRuns()
      const localRecords = includeLocalInBackup ? lib.records.map((r) => ({ ...r })) : []
      if (!harnessRuns.length && !localRecords.length && !hasQuestions) {
        setBackupError('当前浏览器没有任何可导出的试验记录。')
        return
      }
      const questions = hasQuestions ? await experiments.backup() : undefined
      const { bytes, manifest: mf } = await exportBackupZip({
        harnessRuns,
        localRecords,
        attachments: questions
          ? {
              'questions/library.json': questions.library,
              ...(questions.results ? { 'questions/results.zip': questions.results } : {}),
            }
          : undefined,
      })
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
      downloadBytes(`llmbench-backup-${stamp}.zip`, bytes, 'application/zip')
      store.markBackedUp()
      setBackupNotice(
        `已导出备份包，包含 Harness ${mf.harnessCount} 条、我的试验 ${mf.localCount} 条和题库作答 ${experiments.rows.length} 条。请保管好私人备份。`,
      )
    } catch (e) {
      setBackupError(e instanceof Error ? e.message : '导出备份失败')
    }
  }

  async function handlePickBackupFile(file: File | undefined) {
    if (!file || busy) return
    setMerging(true)
    setMergePlan(null)
    setConflictStrategy('keep_newer')
    setBackupError('')
    setBackupNotice('')
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      setExtra(undefined)
      const decoded = await parseBackupBytes(bytes, file.name, async (files) => {
        const library = files['questions/library.json']
        if (library)
          setExtra(await experiments.inspectBackup(library, files['questions/results.zip']))
      })
      const incoming = await inspectExperiments(decoded, lib.list)
      setPreview(lib.records)
      const [existingHarness, existingLocal] = await Promise.all([
        store.loadAllRuns().then((list) => Promise.all(list.map(wrapHarnessRecord))),
        Promise.all(lib.records.map(wrapExperiment)),
      ])
      const plan = planLibraryMerge([...existingHarness, ...existingLocal], incoming)
      setMergePlan(plan)
      setBackupNotice(
        `解析完成：共 ${incoming.length} 条记录（新增 ${plan.newCount}，完全一致 ${plan.identicalCount}，冲突 ${plan.conflictCount}）。`,
      )
    } catch (e) {
      setMergePlan(null)
      setBackupError(e instanceof Error ? e.message : '无法解析备份文件')
    } finally {
      setMerging(false)
    }
  }

  async function handleApplyBackupMerge() {
    if (!mergePlan || busy || needsChoice) return
    setMerging(true)
    setBackupError('')
    setBackupNotice('')
    let harnessApplied = 0
    let localApplied = 0
    try {
      const { toUpsert, skipped, renamed } = applyLibraryMerge(mergePlan, conflictStrategy)
      const local = await Promise.all(
        toUpsert.filter((r) => r.scope === 'local').map(mergedExperiment),
      )
      if (local.length) {
        await lib.restore(local, preview)
        localApplied = local.length
      }
      for (const rec of toUpsert) {
        if (rec.scope === 'harness') {
          if (!(await store.saveRun(rec.payload as unknown as HarnessRunRecord)))
            throw new Error('Harness 记录写入失败。')
          harnessApplied++
        }
      }
      if (extra) await extra.apply()
      setBackupNotice(
        `合并完成，写入 Harness ${harnessApplied} 条、我的试验 ${localApplied} 条，跳过 ${skipped} 条${renamed ? `，保留副本 ${renamed} 条` : ''}。` +
          (extra?.message ?? ''),
      )
    } catch (e) {
      const reason = e instanceof Error ? e.message : '应用合并失败。'
      setBackupError(
        `${reason}已停止合并。已写入 Harness ${harnessApplied} 条、我的试验 ${localApplied} 条，请重新导入备份后再试。`,
      )
    } finally {
      setMergePlan(null)
      setMerging(false)
      if (harnessApplied) onImport()
    }
  }

  return (
    <div className="wh-backup-layout">
      <section className="panel wh-card">
        <div className="wh-section-head">
          <h3>备份本地试验</h3>
          <span className={'wh-backup-pill ' + (store.persisted ? 'ok' : 'warn')}>
            {store.persisted ? '已获持久化配额' : '浏览器常规配额（建议定期导出）'}
          </span>
        </div>

        <div className="wh-backup-stats">
          <div className="wh-stat-box">
            <small>历史会话与自测</small>
            <b>{store.summaries.length}</b>
          </div>
          <div className="wh-stat-box">
            <small>专项记录</small>
            <b>{lib.records.length}</b>
          </div>
          <div className="wh-stat-box">
            <small>题库作答</small>
            <b>{experiments.rows.length}</b>
          </div>
          <div className="wh-stat-box">
            <small>上次备份时间</small>
            <b>{formatDate(store.lastBackupAt)}</b>
          </div>
        </div>

        <div className="wh-backup-controls">
          {includeLocalInBackup && lib.invalid.length > 0 && (
            <p role="alert">
              有 {lib.invalid.length} 条不兼容记录未打包，可在「试验记录」下载原始数据。
            </p>
          )}
          {hasQuestions && (
            <p className="wh-muted">
              包含 {experiments.rows.length} 次题库作答、{experiments.plans.length} 个测试方案和{' '}
              {experiments.sets.length}{' '}
              个题组。私人备份含完整轨迹、提示词和程序，不含模型连接绑定。对外分享请在题库导出测试结果。
            </p>
          )}
          <label className="wh-inline-check">
            <input
              type="checkbox"
              checked={includeLocalInBackup}
              onChange={(e) => setIncludeLocalInBackup(e.target.checked)}
            />
            <span>同时打包专项记录（BlackBox / MRBench / HTML / Poker）</span>
          </label>
          <button type="button" className="primary" disabled={busy} onClick={handleExportZip}>
            <Download size={15} /> 导出整库备份（.zip）
          </button>
        </div>
      </section>

      <section className="panel wh-card">
        <div className="wh-section-head">
          <h3>导入与合并记录</h3>
          <small className="wh-muted">支持 .zip 备份包或单条 .json，自动按哈希去重</small>
        </div>

        <p className="wh-muted">
          如需复判成绩 ZIP，请<a href={base + 'lab/?tab=compare'}>导入题库成绩</a>。 如需迁移
          Harness 设置，请单独<a href={base + 'lab/?tab=settings'}>管理配置预设</a>。
        </p>
        <label className="drop wh-drop">
          <Upload size={18} />
          <b>选择备份包（.zip 或 .json）以预览合并计划</b>
          <small>自动识别新增、完全重复与冲突记录，确认前不会覆盖本地数据</small>
          <input
            type="file"
            disabled={busy}
            accept=".zip,.json"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              void handlePickBackupFile(file)
            }}
          />
        </label>

        {backupError && (
          <div className="wh-alert bad" role="alert">
            {backupError}
          </div>
        )}
        {backupNotice && <div className="wh-alert info">{backupNotice}</div>}

        {mergePlan && (
          <div className="wh-merge-preview">
            {extra && <p>{extra.message}</p>}
            {needsChoice && (
              <p role="alert">
                部分试验缺少更新时间或时间相同，无法判断先后。请核对进度，选择保留两份、覆盖或跳过冲突项。
              </p>
            )}
            <div className="wh-merge-bar">
              <div className="wh-run-tags">
                <span className="wh-pill accent">新增 {mergePlan.newCount}</span>
                <span className="wh-pill">完全一致 {mergePlan.identicalCount}</span>
                <span className={'wh-pill ' + (mergePlan.conflictCount ? 'bad' : '')}>
                  冲突 {mergePlan.conflictCount}
                </span>
              </div>
              <div className="wh-merge-actions">
                <label>
                  <span>冲突策略</span>
                  <select
                    value={conflictStrategy}
                    onChange={(e) => setConflictStrategy(e.target.value as ConflictStrategy)}
                  >
                    <option value="keep_newer">保留较新版本</option>
                    <option value="keep_both">保留两份（副本）</option>
                    <option value="overwrite">用导入覆盖本地</option>
                    <option value="skip">跳过冲突项</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="primary"
                  disabled={busy || needsChoice}
                  onClick={handleApplyBackupMerge}
                >
                  <RefreshCw size={14} /> 确认执行合并
                </button>
              </div>
            </div>

            <div className="wh-table-wrap">
              <table className="wh-table">
                <thead>
                  <tr>
                    <th>状态</th>
                    <th>分类</th>
                    <th>名称</th>
                    <th>摘要指纹</th>
                  </tr>
                </thead>
                <tbody>
                  {mergePlan.items.map((item, idx) => (
                    <tr key={idx}>
                      <td>
                        <span
                          className={
                            'wh-badge ' +
                            (item.status === 'new'
                              ? 'ok'
                              : item.status === 'conflict'
                                ? 'warn'
                                : '')
                          }
                        >
                          {item.status === 'new'
                            ? '新增'
                            : item.status === 'identical'
                              ? '已存在'
                              : '冲突'}
                        </span>
                      </td>
                      <td>{item.incoming.scope === 'harness' ? 'Harness' : item.incoming.kind}</td>
                      <td>
                        {item.incoming.name}
                        {item.status === 'conflict' &&
                          item.existing &&
                          item.incoming.scope === 'local' && (
                            <small className="sub">
                              本地 {progressLabel(item.existing)}{' '}
                              {item.existing.payload.updated
                                ? formatDate(item.existing.updated)
                                : '更新时间未知'}
                              {' / '}导入 {progressLabel(item.incoming)}{' '}
                              {item.incoming.payload.updated
                                ? formatDate(item.incoming.updated)
                                : '更新时间未知'}
                            </small>
                          )}
                      </td>
                      <td>
                        <code>{item.incoming.digest.slice(0, 10)}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
