import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { canonical, ensure, sha } from '@llmbench/common'
import { summarizeHarnessRun } from './runner.ts'
import type { HarnessCaseRun, HarnessRunRecord } from './types.ts'

export const BACKUP_FORMAT = 'llmbench-backup-v1'

export interface BackupEntryMeta {
  id: string
  scope: 'harness' | 'local'
  kind: string
  name: string
  created: number
  updated: number
  digest: string
  file: string
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT
  exportedAt: string
  count: number
  harnessCount: number
  localCount: number
  entries: BackupEntryMeta[]
}

export interface BackupRecord {
  id: string
  scope: 'harness' | 'local'
  kind: string
  name: string
  created: number
  updated: number
  digest: string
  payload: Record<string, unknown>
}

export type ConflictStrategy = 'keep_newer' | 'overwrite' | 'keep_both' | 'skip'

export interface MergePlanItem {
  status: 'new' | 'identical' | 'conflict'
  incoming: BackupRecord
  existing?: BackupRecord
}

export interface MergePlan {
  items: MergePlanItem[]
  newCount: number
  identicalCount: number
  conflictCount: number
}

const SENSITIVE_KEYS = new Set(['apiKey', 'api_key', 'authorization', 'token', 'secret'])

export function sanitizeForExport<T>(input: T): T {
  if (Array.isArray(input)) return input.map((item) => sanitizeForExport(item)) as T
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k)) continue
      out[k] = sanitizeForExport(v)
    }
    return out as T
  }
  return input
}

export async function recordDigest(payload: unknown): Promise<string> {
  return (await sha(canonical(sanitizeForExport(payload)))).slice(0, 20)
}

export async function wrapHarnessRecord(run: HarnessRunRecord): Promise<BackupRecord> {
  const clean = sanitizeForExport(run)
  return {
    id: clean.id,
    scope: 'harness',
    kind: 'harness',
    name: clean.name,
    created: clean.created,
    updated: clean.updated,
    digest: await recordDigest(clean),
    payload: clean as unknown as Record<string, unknown>,
  }
}

export async function wrapLocalRecord(rec: Record<string, unknown>): Promise<BackupRecord> {
  const clean = sanitizeForExport(rec)
  const id = String(clean.id ?? '')
  const created = typeof clean.created === 'number' ? clean.created : Date.now()
  return {
    id,
    scope: 'local',
    kind: String(clean.kind ?? 'unknown'),
    name: String(clean.name ?? id),
    created,
    updated: typeof clean.updated === 'number' ? clean.updated : created,
    digest: await recordDigest(clean),
    payload: clean,
  }
}

export async function exportBackupZip(input: {
  harnessRuns: HarnessRunRecord[]
  localRecords?: Record<string, unknown>[]
  questions?: { library: Uint8Array; results?: Uint8Array }
}): Promise<{ bytes: Uint8Array; manifest: BackupManifest }> {
  const wrapped: BackupRecord[] = []
  for (const r of input.harnessRuns) wrapped.push(await wrapHarnessRecord(r))
  for (const r of input.localRecords ?? []) {
    if (r && typeof r === 'object' && typeof r.id === 'string') {
      wrapped.push(await wrapLocalRecord(r))
    }
  }

  const files: Record<string, Uint8Array> = {}
  if (input.questions) {
    files['questions/library.json'] = input.questions.library
    if (input.questions.results) files['questions/results.zip'] = input.questions.results
  }
  const entries: BackupEntryMeta[] = []
  for (const rec of wrapped) {
    const safeId = rec.id.replace(/[^a-zA-Z0-9._-]/g, '_')
    const file = `${rec.scope}/${safeId}.json`
    entries.push({
      id: rec.id,
      scope: rec.scope,
      kind: rec.kind,
      name: rec.name,
      created: rec.created,
      updated: rec.updated,
      digest: rec.digest,
      file,
    })
    files[file] = strToU8(JSON.stringify(rec.payload, null, 2))
  }

  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    count: entries.length,
    harnessCount: entries.filter((e) => e.scope === 'harness').length,
    localCount: entries.filter((e) => e.scope === 'local').length,
    entries,
  }
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2))
  return { bytes: zipSync(files, { level: 6 }), manifest }
}

export async function parseBackupBytes(
  bytes: Uint8Array,
  filename = '',
  questions?: (library: Uint8Array, results?: Uint8Array) => Promise<void>,
): Promise<BackupRecord[]> {
  // Support both ZIP archive and raw JSON (single HarnessRunRecord, array, or bundle JSON)
  const isZip =
    (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) ||
    filename.toLowerCase().endsWith('.zip')

  if (isZip) {
    const entries = unzipSync(bytes)
    const manifestBytes = entries['manifest.json']
    ensure(manifestBytes, '备份 ZIP 缺少 manifest.json')
    const manifest = JSON.parse(strFromU8(manifestBytes)) as BackupManifest
    ensure(
      manifest?.format === BACKUP_FORMAT && Array.isArray(manifest.entries),
      '不支持的备份包格式',
    )
    if (entries['questions/library.json'] && questions)
      await questions(entries['questions/library.json'], entries['questions/results.zip'])
    const out: BackupRecord[] = []
    for (const meta of manifest.entries) {
      const fileBytes = entries[meta.file]
      ensure(fileBytes, `备份包缺少记录文件：${meta.file}`)
      const payload = JSON.parse(strFromU8(fileBytes)) as Record<string, unknown>
      const rec =
        meta.scope === 'harness'
          ? await wrapHarnessRecord(payload as unknown as HarnessRunRecord)
          : await wrapLocalRecord(payload)
      out.push(rec)
    }
    return out
  }

  const parsed = JSON.parse(strFromU8(bytes)) as unknown
  if (Array.isArray(parsed)) {
    const out: BackupRecord[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      if (obj.kind === 'harness')
        out.push(await wrapHarnessRecord(obj as unknown as HarnessRunRecord))
      else if (typeof obj.id === 'string') out.push(await wrapLocalRecord(obj))
    }
    return out
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    if (obj.kind === 'harness') return [await wrapHarnessRecord(obj as unknown as HarnessRunRecord)]
    if (obj.format === BACKUP_FORMAT && Array.isArray(obj.records)) {
      return parseBackupBytes(strToU8(JSON.stringify(obj.records)), 'records.json')
    }
    if (typeof obj.id === 'string') return [await wrapLocalRecord(obj)]
  }
  throw new Error('无法识别的备份文件内容，请选择 LLMBench 备份 ZIP 或 JSON 文件')
}

export function planLibraryMerge(existing: BackupRecord[], incoming: BackupRecord[]): MergePlan {
  const byKey = new Map(existing.map((e) => [`${e.scope}:${e.id}`, e]))
  const items: MergePlanItem[] = []
  let newCount = 0
  let identicalCount = 0
  let conflictCount = 0

  for (const inc of incoming) {
    const match = byKey.get(`${inc.scope}:${inc.id}`)
    if (!match) {
      newCount++
      items.push({ status: 'new', incoming: inc })
    } else if (match.digest === inc.digest) {
      identicalCount++
      items.push({ status: 'identical', incoming: inc, existing: match })
    } else {
      conflictCount++
      items.push({ status: 'conflict', incoming: inc, existing: match })
    }
  }
  return { items, newCount, identicalCount, conflictCount }
}

export function applyLibraryMerge(
  plan: MergePlan,
  strategy: ConflictStrategy,
): { toUpsert: BackupRecord[]; skipped: number; renamed: number } {
  const toUpsert: BackupRecord[] = []
  let skipped = 0
  let renamed = 0

  for (const item of plan.items) {
    if (item.status === 'identical') {
      skipped++
      continue
    }
    if (item.status === 'new') {
      toUpsert.push(item.incoming)
      continue
    }
    // conflict
    if (strategy === 'skip') {
      skipped++
    } else if (strategy === 'overwrite') {
      toUpsert.push(item.incoming)
    } else if (strategy === 'keep_newer') {
      if (item.incoming.updated > (item.existing?.updated ?? 0)) {
        toUpsert.push(item.incoming)
      } else {
        skipped++
      }
    } else {
      // keep_both: clone incoming under a fresh UUID
      const nextId = crypto.randomUUID()
      const clonedPayload = structuredClone(item.incoming.payload)
      clonedPayload.id = nextId
      clonedPayload.name = `${item.incoming.name}（合并副本）`
      toUpsert.push({
        ...item.incoming,
        id: nextId,
        name: String(clonedPayload.name),
        payload: clonedPayload,
      })
      renamed++
    }
  }
  return { toUpsert, skipped, renamed }
}

export function canMergeHarnessRuns(runs: HarnessRunRecord[]): { ok: boolean; reason?: string } {
  if (runs.length < 2) return { ok: false, reason: '请至少选择两条 Harness 记录进行拼卷合并' }
  if (runs.some((run) => run.chat)) return { ok: false, reason: '普通对话不能参与拼卷合并' }
  const base = runs[0]
  for (const r of runs.slice(1)) {
    if ((r.systemPrompt?.trim() ?? '') !== (base.systemPrompt?.trim() ?? '')) {
      return { ok: false, reason: '所选记录的系统提示词不同，无法合并' }
    }
    if (r.scenarioId !== base.scenarioId || r.scenarioHash !== base.scenarioHash) {
      return { ok: false, reason: '所选记录的场景或版本不一致，无法合并' }
    }
    if (r.harnessFingerprint !== base.harnessFingerprint) {
      return { ok: false, reason: '所选记录的 Harness 能力档位或预算指纹不同，禁止串榜合并' }
    }
    if (
      r.mode !== base.mode ||
      r.endpointHash !== base.endpointHash ||
      r.modelFingerprint !== base.modelFingerprint
    ) {
      return { ok: false, reason: '运行模式、服务地址或模型设置不一致' }
    }
    if (r.model !== base.model || r.api !== base.api || r.effort !== base.effort) {
      return { ok: false, reason: '所选记录的模型、协议或推理档位不一致' }
    }
  }
  return { ok: true }
}

function rankCase(c: HarnessCaseRun): number {
  const stateRank =
    c.state === 'completed' ? 4 : c.state === 'timeout' ? 2 : c.state === 'failed' ? 1 : 0
  const scoreRank = c.grade ? c.grade.score : 0
  return stateRank * 1000 + scoreRank
}

/**
 * Losslessly combine two or more compatible Harness runs (same scenario, fingerprint, model)
 * by selecting the best/newest run for each caseId and preserving provenance hashes.
 */
export function mergeCompatibleHarnessRuns(
  runs: HarnessRunRecord[],
  name?: string,
): HarnessRunRecord {
  const check = canMergeHarnessRuns(runs)
  ensure(check.ok, check.reason || '记录不兼容，无法合并')
  const sorted = [...runs].sort((a, b) => a.updated - b.updated)
  const base = sorted[sorted.length - 1]
  const byCase = new Map<string, HarnessCaseRun>()

  for (const r of sorted) {
    for (const c of r.cases) {
      const prev = byCase.get(c.caseId)
      const candidate: HarnessCaseRun = {
        ...structuredClone(c),
        mergedFrom: c.mergedFrom ?? r.id,
      }
      if (!prev) {
        byCase.set(c.caseId, candidate)
      } else {
        const prevRank = rankCase(prev)
        const candRank = rankCase(candidate)
        if (
          candRank > prevRank ||
          (candRank === prevRank && (candidate.finishedAt ?? 0) >= (prev.finishedAt ?? 0))
        ) {
          byCase.set(c.caseId, candidate)
        }
      }
    }
  }

  const now = Date.now()
  const cases = [...byCase.values()].sort((a, b) => a.caseId.localeCompare(b.caseId))
  const merged: HarnessRunRecord = {
    ...structuredClone(base),
    id: crypto.randomUUID(),
    name: name?.trim() || `${base.model} · ${base.manifest.tier} · ${base.scenarioTitle}（合并）`,
    created: Math.min(...runs.map((r) => r.created)),
    updated: now,
    state: cases.every((c) => c.state === 'completed') ? 'completed' : 'paused',
    cases,
    mergedFrom: runs.map((r) => r.id),
  }
  return summarizeHarnessRun(merged)
}
