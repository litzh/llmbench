import { matchesDataset } from '@llmbench/engine/types'
import { ensure } from '@llmbench/common'
import { verify } from '@llmbench/engine/score'
import { wrapLocalRecord, type BackupRecord, type MergePlanItem } from 'web-harness'
import type { Benchmark } from './data'
import { loadBank, liveRecord, prepareRecord } from './live'
import type { Local } from './local'
import { parseLocal } from './localRecords'

export const wrapExperiment = (record: Local) => wrapLocalRecord({ ...record })

// Creation time and time spent answering cannot order edits on two devices.
export function unknownRevision({ status, incoming, existing }: MergePlanItem) {
  return (
    status === 'conflict' &&
    incoming.scope === 'local' &&
    (!incoming.payload.updated ||
      !existing?.payload.updated ||
      incoming.updated === existing.updated)
  )
}

export function progressLabel(entry: BackupRecord) {
  const journal = entry.kind === 'live' ? entry.payload.experiment : entry.payload
  if (!journal || typeof journal !== 'object' || !('ids' in journal) || !Array.isArray(journal.ids))
    return ''
  const rows =
    'predictions' in journal
      ? journal.predictions
      : 'trials' in journal
        ? journal.trials
        : undefined
  return Array.isArray(rows) ? rows.length + '/' + journal.ids.length + ' 题' : ''
}

export async function inspectExperiments(incoming: BackupRecord[], list: Benchmark[]) {
  const seen = new Set<string>()
  const banks = new Map<string, ReturnType<typeof loadBank>>()
  return Promise.all(
    incoming.map(async (entry) => {
      const key = entry.scope + ':' + entry.id
      ensure(!seen.has(key), '备份包含重复的记录编号')
      seen.add(key)
      if (entry.scope !== 'local') return entry
      const raw = entry.payload
      try {
        // The lab exports a bare Engine journal. A full ZIP includes the site envelope.
        if (!raw.kind && raw.version && raw.benchmark)
          return await wrapExperiment(await prepareRecord(raw, list, false))
        const record = await parseLocal(raw)
        const b = list.find((item) => item.id === record.benchmark)
        if (record.kind === 'live' && b && matchesDataset(record.experiment, b)) {
          ensure(
            b.execution === 'browser' &&
              b.scoring !== 'blackbox' &&
              b.scoring !== 'poker-challenge',
            '试验类型错误',
          )
          const run = await verify(record.experiment, b)
          if (!banks.has(b.id)) banks.set(b.id, loadBank(b))
          Object.assign(record, liveRecord(run, await banks.get(b.id)!, record.name))
        }
        if (record.kind === 'html' && b) {
          ensure(b.scoring === 'manual', '此项目不支持 HTML 作品')
          if (b.hash === record.hash)
            ensure(
              b.suites.some((s) => s.ids.includes(record.caseId)),
              '无效的作品题号',
            )
        }
        if (record.kind === 'blackbox' && b) ensure(b.scoring === 'blackbox', '试验类型错误')
        if (record.kind === 'poker-challenge') {
          const { verifyChallengeRecord } = await import('./pokerChallenge')
          await verifyChallengeRecord(record, list)
        }
        if (record.kind === 'poker' && b) ensure(b.poker, '试验类型错误')
        return await wrapExperiment(record)
      } catch {
        throw new Error('无法导入试验「' + entry.name + '」，请检查记录格式、题库版本和答题数据。')
      }
    }),
  )
}

export function mergedExperiment(entry: BackupRecord) {
  // keep_both assigns a new envelope ID. A resumable journal owns that same ID.
  const raw = entry.payload
  if (raw.kind === 'live' && raw.experiment && typeof raw.experiment === 'object')
    return parseLocal({ ...raw, experiment: { ...raw.experiment, id: entry.id } })
  if (raw.kind === 'blackbox') return parseLocal({ ...raw, name: entry.name.slice(0, 200) })
  return parseLocal(raw)
}
