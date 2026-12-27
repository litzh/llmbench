import { ensure } from '@llmbench/common'
import { compatible } from '@llmbench/blackbox/version'
import { parseRecord, regradeRecord, type BoxRecord } from 'blackbox/record'
import { checkCode } from 'blackbox/sandbox/browser'
import { puzzles } from './registry'

export async function importBox(
  raw: unknown,
  current: Record<string, string> | undefined,
): Promise<BoxRecord> {
  const data = await parseRecord(raw)
  ensure(compatible(data, current), '黑盒记录与当前题库版本不一致')
  return regradeRecord(data, puzzles, checkCode)
}
