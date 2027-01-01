import { ensure } from '@llmbench/common'

// v3.1 retains its original maze-01…maze-40 IDs in the bank, hashes and runs.
// Reserve the corresponding global numbers even though there are no separate
// content/questions directories for this bank.
const first = 118
export const mazeQuestionCount = 40

export function isMazeQuestionNumber(n: number) {
  return n >= first && n < first + mazeQuestionCount
}

export function globalMazeId(nativeId: string) {
  const n = first + Number(nativeId.slice(5)) - 1
  ensure(/^maze-\d{2}$/.test(nativeId) && isMazeQuestionNumber(n), '未分配全局题号的迷宫 ' + nativeId)
  return 'Q' + String(n).padStart(4, '0')
}
