import { useState } from 'react'
import { Download, RefreshCw, Upload } from 'lucide-react'
import {
  exportBackupZip,
  parseBackupBytes,
  planLibraryMerge,
  applyLibraryMerge,
  wrapHarnessRecord,
  wrapLocalRecord,
  type HarnessRunRecord,
  type ConflictStrategy,
  type MergePlan,
  sanitizeForExport,
} from '../../../../packages/engine/harness/index.ts'
import type { Library, Local } from '../../lib/local'
import type { HarnessStore } from '../../lib/harnessStore'

function downloadBytes(name: string, bytes: Uint8Array, mime: string) {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function formatDate(ts: number) {
  if (!ts) return '从未'
  return new Date(ts).toLocaleString('zh-CN', { hour12: false })
}

export function downloadRun(record: HarnessRunRecord) {
  const bytes = new TextEncoder().encode(JSON.stringify(sanitizeForExport(record), null, 2))
  downloadBytes(
    `harness-${record.scenarioId}-${record.id.slice(0, 8)}.json`,
    bytes,
    'application/json',
  )
}

export default function BackupPanel({
  lib,
  store,
  onImport,
}: {
  lib: Library
  store: HarnessStore
  onImport: () => void
}) {
  const [busy, setMerging] = useState(false)
  // Backup & merge state
  const [includeLocalInBackup, setIncludeLocalInBackup] = useState(true)
  const [mergePlan, setMergePlan] = useState<MergePlan | null>(null)
  const [conflictStrategy, setConflictStrategy] = useState<ConflictStrategy>('keep_newer')
  const [backupNotice, setBackupNotice] = useState('')
  const [backupError, setBackupError] = useState('')

  async function handleExportZip() {
    setBackupError('')
    setBackupNotice('')
    try {
      const harnessRuns = await store.loadAllRuns()
      const localRecords = includeLocalInBackup
        ? (lib.records as unknown as Record<string, unknown>[])
        : []
      if (!harnessRuns.length && !localRecords.length) {
        setBackupError('当前浏览器没有任何可导出的实验记录。')
        return
      }
      const { bytes, manifest: mf } = await exportBackupZip({ harnessRuns, localRecords })
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
      downloadBytes(`llmbench-backup-${stamp}.zip`, bytes, 'application/zip')
      store.markBackedUp()
      setBackupNotice(
        `已导出备份包（共 ${mf.count} 条：Harness ${mf.harnessCount} 条、我的实验 ${mf.localCount} 条，已脱敏并压缩）。`,
      )
    } catch (e) {
      setBackupError(e instanceof Error ? e.message : '导出备份失败')
    }
  }

  async function handlePickBackupFile(file: File | undefined) {
    if (!file) return
    setBackupError('')
    setBackupNotice('')
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const incoming = await parseBackupBytes(bytes, file.name)
      const [existingHarness, existingLocal] = await Promise.all([
        store.loadAllRuns().then((list) => Promise.all(list.map(wrapHarnessRecord))),
        Promise.all((lib.records as unknown as Record<string, unknown>[]).map(wrapLocalRecord)),
      ])
      const plan = planLibraryMerge([...existingHarness, ...existingLocal], incoming)
      setMergePlan(plan)
      setBackupNotice(
        `解析完成：共 ${incoming.length} 条记录（新增 ${plan.newCount}，完全一致 ${plan.identicalCount}，冲突 ${plan.conflictCount}）。`,
      )
    } catch (e) {
      setMergePlan(null)
      setBackupError(e instanceof Error ? e.message : '无法解析备份文件')
    }
  }

  async function handleApplyBackupMerge() {
    if (!mergePlan || busy) return
    setMerging(true)
    setBackupError('')
    setBackupNotice('')
    let harnessApplied = 0
    let localApplied = 0
    try {
      const { toUpsert, skipped, renamed } = applyLibraryMerge(mergePlan, conflictStrategy)
      for (const rec of toUpsert) {
        if (rec.scope === 'harness') {
          if (!(await store.saveRun(rec.payload as unknown as HarnessRunRecord)))
            throw new Error('Harness 记录写入失败。')
          harnessApplied++
        } else {
          if (!(await lib.update(rec.payload as unknown as Local)))
            throw new Error('我的实验记录写入失败。')
          localApplied++
        }
      }
      setBackupNotice(
        `合并完成：写入 Harness ${harnessApplied} 条、我的实验 ${localApplied} 条，跳过 ${skipped} 条${renamed ? `，保留副本 ${renamed} 条` : ''}。`,
      )
    } catch (e) {
      const reason = e instanceof Error ? e.message : '应用合并失败。'
      setBackupError(
        `${reason}已停止合并。已写入 Harness ${harnessApplied} 条、我的实验 ${localApplied} 条，请重新导入备份后再试。`,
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
          <h3>浏览器存储健康与整库备份导出</h3>
          <span className={'wh-backup-pill ' + (store.persisted ? 'ok' : 'warn')}>
            {store.persisted ? '已获持久化配额' : '浏览器常规配额（建议定期导出）'}
          </span>
        </div>

        <div className="wh-backup-stats">
          <div className="wh-stat-box">
            <small>Harness 记录</small>
            <b>{store.summaries.length}</b>
          </div>
          <div className="wh-stat-box">
            <small>「我的实验」记录</small>
            <b>{lib.records.length}</b>
          </div>
          <div className="wh-stat-box">
            <small>距上次备份新增</small>
            <b>{store.unsavedCount}</b>
          </div>
          <div className="wh-stat-box">
            <small>上次备份时间</small>
            <b>{formatDate(store.lastBackupAt)}</b>
          </div>
        </div>

        <div className="wh-backup-controls">
          <label className="wh-inline-check">
            <input
              type="checkbox"
              checked={includeLocalInBackup}
              onChange={(e) => setIncludeLocalInBackup(e.target.checked)}
            />
            <span>同时打包「我的实验」中的历史记录（BlackBox / MRBench / HTML / Poker）</span>
          </label>
          <button type="button" className="primary" disabled={busy} onClick={handleExportZip}>
            <Download size={15} /> 导出整库备份（.zip）
          </button>
        </div>
      </section>

      <section className="panel wh-card">
        <div className="wh-section-head">
          <h3>跨浏览器导入与无损合并</h3>
          <small className="wh-muted">支持 .zip 备份包或单条 .json，自动按哈希去重</small>
        </div>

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
                  disabled={busy}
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
                      <td>{item.incoming.name}</td>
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
