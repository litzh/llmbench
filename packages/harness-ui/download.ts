import { sanitizeForExport, type HarnessRunRecord } from '@llmbench/harness'

export function downloadBytes(name: string, bytes: Uint8Array, mime: string) {
  const blob = new Blob([bytes.slice()], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadRun(record: HarnessRunRecord) {
  const bytes = new TextEncoder().encode(JSON.stringify(sanitizeForExport(record), null, 2))
  downloadBytes(
    `harness-${record.scenarioId}-${record.id.slice(0, 8)}.json`,
    bytes,
    'application/json',
  )
}
